import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
	readEvents,
	setupAnalytics,
} from "../../../../test/fakes/analyticsReview";
import { FakeVcs } from "../../../../test/fakes/FakeVcs";
import { ANSWERS, FILES } from "../../../../test/fakes/flowsReview";
import type { HostDiscussion, MrApprovalState } from "../../../ports/git-host";
import type { AgentTurn, ReviewAgent } from "../../../ports/review-agent";
import { parseFileDiffs } from "../../../shared/diff-parse";
import { onePagerLocation } from "../one-pager";
import { EVENTS, type EventName } from "./events";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const approval = (approved: boolean): MrApprovalState => ({
	approved,
	currentUser: "sam",
	approvalsLeft: null,
	approvedBy: approved ? ["sam"] : [],
	rules: [],
});
const SCORES = {
	version: 1,
	files: ["api.ts", "app.ts"].map((path, index) => ({
		path,
		spans: [
			{
				side: "new",
				startLine: 1,
				endLine: 1,
				score: index === 0 ? 5 : 2,
				reason: "It sends data.",
			},
		],
		title: "Send",
		why: null,
		beforeAfter: [{ before: null, after: "It sends." }],
		notObvious: [],
	})),
};
const LAYERS = {
	version: 1,
	layers: [{ title: "Sending", tldr: "It sends.", files: ["api.ts"] }],
};

/** Writes the answer that the message asks for. */
class FakeAgent implements ReviewAgent {
	supportsScopedWrites = true;
	hold: Promise<void> | null = null;
	answer: "text" | "error" | "one-pager" = "text";
	onePagerPath = "";
	async preflight(): Promise<void> {}
	async *run(turn: AgentTurn) {
		const { message, writeDir = "", signal } = turn;
		await this.hold;
		if (signal?.aborted) return;
		const flowsAnswer = ANSWERS[basename(writeDir)];
		const file = /(?:absolute path|Output file): (\S+)/.exec(message)?.[1];
		if (file?.includes("/layers/"))
			await Bun.write(file, JSON.stringify(LAYERS));
		else if (file?.endsWith("comment.md")) await Bun.write(file, "Check it");
		else if (file?.includes("/importance/"))
			await Bun.write(file, JSON.stringify(SCORES));
		else if (flowsAnswer)
			await Bun.write(
				join(writeDir, "output.json"),
				JSON.stringify(flowsAnswer),
			);
		if (this.answer === "one-pager")
			await Bun.write(this.onePagerPath, "# New");
		if (this.answer === "error")
			yield { kind: "error", message: "The agent broke" } as const;
		else {
			yield { kind: "text", delta: "One " } as const;
			yield { kind: "tool", name: "read", phase: "start" } as const;
			yield { kind: "text", delta: "answer" } as const;
		}
		yield { kind: "turn_end" } as const;
	}
}

async function setup(options: Parameters<typeof setupAnalytics>[0] = {}) {
	const root = await mkdtemp(join(tmpdir(), "analytics-review-"));
	cleanups.push(() => rm(root, { recursive: true, force: true }));
	const agent = new FakeAgent();
	const host = { approved: false, discussions: [] as HostDiscussion[] };
	const review = await setupAnalytics({
		agent,
		diff: parseFileDiffs(FILES),
		layerDiff: FILES,
		importanceDir: join(root, "importance"),
		onePagerDir: join(root, "one-pager"),
		paths: {
			layersDir: join(root, "layers"),
			promptDir: join(root, "prompt"),
			layerPath: (id) => join(root, "layers", `${id}.json`),
			promptPath: (id) => join(root, "prompt", `${id}.md`),
		},
		mr: { author: "Sam" },
		getDiscussions: async () => host.discussions,
		gitHost: {
			fetchApprovalState: async () => approval(host.approved),
			approveMr: async () => {
				host.approved = true;
				return approval(true);
			},
			unapproveMr: async () => {
				host.approved = false;
				return approval(false);
			},
			createDiscussion: async () => ({
				id: "d1",
				resolved: false,
				notes: [],
				position: null,
			}),
		},
		...options,
	});
	cleanups.push(review.cleanUp);
	const post = async (path: string, body: unknown) => {
		const response = await review.send(path, body);
		return { status: response.status, text: await response.text() };
	};
	return {
		...review,
		agent,
		host,
		onePagerDir: join(root, "one-pager"),
		post,
		chatId: async () => (await review.store.read())?.chats[0]?.id ?? "",
		makeScores: () => post("/api/importance/observe", {}),
		makeFlows: async () => {
			await (await review.start()).text();
			return (await review.get()).file?.buildId ?? "";
		},
	};
}
const allRows = (path: string) =>
	(Object.keys(EVENTS) as EventName[]).flatMap((event) =>
		readEvents(path, event).map(({ event: name }) => name),
	);
/** Gives the background work time to come into the file. */
const pause = () => Bun.sleep(30);

test("records one PR opened for a run, also with a reload and a second tab", async () => {
	const review = await setup();
	for (let i = 0; i < 3; i++) await review.send("/api/state");
	await review.observe("overview");
	expect(await review.end("pr_opened")).toEqual([
		expect.objectContaining({
			pr_id: "gitlab.example.com/group/project!42",
			head_sha: "head",
			mode: null,
			pr_name: "Remove items",
			changed_lines: 2,
			changed_files: 2,
			test_lines: 0,
			ignored_files: 1,
			ignored_lines: 1,
			is_own: 1,
			is_approved: 0,
		}),
	]);
	expect(allRows(review.path)).toEqual(["pr_opened"]);
});

test("writes nothing when nobody opens the page", async () => {
	const review = await setup();
	await pause();
	await review.recorder.close();
	expect(existsSync(review.path)).toBe(false);
});

test("with the flag off there is no file, no route and no event", async () => {
	const review = await setup();
	await review.flags.set("analytics", false);
	await review.send("/api/state");
	expect((await review.observe("files")).status).toBe(404);
	await review.post("/api/progress", {
		viewedFile: { path: "app.ts", viewed: true },
	});
	await review.recorder.close();
	expect(existsSync(review.path)).toBe(false);
});

test("the feature can be turned on during a review", async () => {
	const review = await setup();
	await review.flags.set("analytics", false);
	await review.send("/api/state");
	await pause();
	await review.flags.set("analytics", true);
	expect((await review.observe("layers")).status).toBe(204);
	expect(await review.end("pr_opened")).toHaveLength(1);
});

test("the review works when the analytics cannot write", async () => {
	const blocked = join(
		await mkdtemp(join(tmpdir(), "analytics-blocked-")),
		"file",
	);
	await Bun.write(blocked, "no folder");
	const review = await setup({ path: join(blocked, "analytics.db") });
	expect((await review.send("/api/state")).status).toBe(200);
	const marked = await review.post("/api/progress", {
		viewedFile: { path: "app.ts", viewed: true },
	});
	expect(marked.status).toBe(200);
	await pause();
	expect((await review.observe("files")).status).toBe(204);
	expect(
		(await review.post("/api/approval", { action: "approve" })).status,
	).toBe(200);
});

test("records what the agents made, and a saved result is no event", async () => {
	const review = await setup();
	await Promise.all([review.makeScores(), review.makeScores()]);
	await review.makeScores();
	await review.post("/api/layers/regenerate", {});
	await review.post("/api/layers/observe", {});
	await review.makeFlows();
	await review.flags.set("one-pager", true);
	await review.post("/api/one-pager/generate", {});
	await review.post("/api/one-pager/generate", {});
	expect(await review.end("importance_generated")).toMatchObject([
		{
			mode: null,
			status: "ready",
			is_first: 1,
			lines_critical: 1,
			lines_low: 1,
			lines_high: 0,
			lines_unscored: 0,
			agent: "claude",
		},
	]);
	expect(readEvents(review.path, "layers_generated")).toMatchObject([
		{ status: "ready", layer_count: 1, files_in_no_layer: 1, is_first: 1 },
	]);
	expect(readEvents(review.path, "flows_generated")).toMatchObject([
		{
			status: "ready",
			flow_count: 1,
			stop_count: 2,
			step_count: 3,
			steps_in_no_flow: 1,
			left_out_flows: 0,
			is_first: 1,
		},
	]);
	expect(readEvents(review.path, "one_pager_generated")).toMatchObject([
		{ is_edit: 0, is_regenerated: 0, is_first: 1 },
		{ is_edit: 0, is_regenerated: 1, is_first: 0 },
	]);
});

test("records a build that failed, and one that the user stopped", async () => {
	const failing: ReviewAgent = {
		preflight: () => Promise.reject(new Error("not signed in")),
		async *run() {},
	};
	const failed = await setup({ agent: failing });
	await (await failed.start()).text();
	expect(await failed.end("flows_generated")).toMatchObject([
		{ status: "failed", flow_count: null },
	]);

	const stopped = await setup();
	stopped.agent.hold = new Promise(() => {});
	const watching = stopped.start().then((response) => response.text());
	await pause();
	await stopped.post("/api/flows/stop", {});
	await watching;
	// It closes the message of a build that is over.
	await stopped.post("/api/flows/stop", {});
	expect(await stopped.end("flows_generated")).toMatchObject([
		{ status: "stopped" },
	]);
});

test("an approval has the state of the review", async () => {
	const review = await setup();
	await review.send("/api/state");
	await review.makeScores();
	const buildId = await review.makeFlows();
	await review.observe("files", [{ event: "diff_viewed", file: "api.ts" }]);
	await pause();
	review.host.discussions = [
		{
			id: "other",
			resolved: false,
			position: null,
			notes: ["sam", "kim"].map((author, index) => ({
				id: `n${index}`,
				author,
				body: "Hi",
				createdAt: "",
				system: false,
			})),
		},
	];
	await review.send("/api/state");
	await review.post("/api/flows/viewed", {
		buildId,
		stepIds: ["s1", "s2"],
		viewed: true,
	});
	await review.post("/api/approval", { action: "approve" });
	await review.send("/api/state");
	await review.send("/api/approval");
	await review.post("/api/approval", { action: "unapprove" });
	expect(await review.end("pr_approved")).toMatchObject([
		{
			source: "app",
			mode: "files",
			changed_lines: 2,
			changed_files: 2,
			files_done: 2,
			flows_total: 1,
			flows_done: 1,
			layers_total: 0,
			importance_progress: 19,
			important_lines: 1,
			important_lines_opened: 1,
			important_lines_done: 1,
			chats_used: 0,
			comments_sent: 0,
			comments_in_remote: 1,
			was_out_of_date: 0,
			is_own: 1,
		},
	]);
	expect(readEvents(review.path, "pr_unapproved")).toHaveLength(1);
});

test("finds an approval in the remote one time, and only when it is new", async () => {
	const first = await setup();
	first.host.approved = true;
	await first.send("/api/state");
	// It was there before the first event.
	expect(await first.end("pr_approved")).toEqual([]);

	const second = await setup();
	await second.send("/api/state");
	await pause();
	second.host.approved = true;
	await second.send("/api/state");
	await second.send("/api/approval");
	expect(await second.end("pr_approved")).toMatchObject([
		{ source: "remote", mode: null },
	]);

	const third = await setup({ path: second.path });
	third.host.approved = true;
	await third.send("/api/state");
	expect(await third.end("pr_approved")).toHaveLength(1);
	expect(readEvents(second.path, "pr_opened")).toHaveLength(2);
});

test("finds an approval in the remote from between two runs", async () => {
	const first = await setup();
	await first.send("/api/state");
	expect(await first.end("pr_approved")).toEqual([]);
	for (let run = 0; run < 2; run++) {
		const next = await setup({ path: first.path });
		next.host.approved = true;
		await next.send("/api/state");
		expect(await next.end("pr_approved")).toMatchObject([
			{ source: "remote", mode: null },
		]);
	}
});

test("an approval whose answer was lost is still from the app", async () => {
	let isLost = false;
	const review = await setup({
		gitHost: {
			fetchApprovalState: async () => approval(isLost),
			approveMr: async () => {
				isLost = true;
				throw new Error("The connection was lost");
			},
		},
	});
	await review.send("/api/state");
	await pause();
	expect(
		(await review.post("/api/approval", { action: "approve" })).status,
	).toBe(502);
	await review.send("/api/approval");
	expect(await review.end("pr_approved")).toMatchObject([{ source: "app" }]);
});

test("a sync is one event, and Refresh without new commits is none", async () => {
	const mr = {
		iid: 42,
		projectPath: "group/project",
		title: "Remove items",
		webUrl: "https://gitlab.example.com/group/project/-/merge_requests/42",
		sourceBranch: "remove",
		targetBranch: "main",
		headSha: "head",
		diffRefs: { baseSha: "base", startSha: "base", headSha: "head" },
	};
	const review = await setup({
		vcs: new FakeVcs({ rangeDiff: FILES.slice(1) }),
		fetchMr: async () => mr,
	});
	expect((await review.post("/api/sync", {})).status).toBe(200);
	mr.headSha = "head-after-the-new-commits";
	mr.diffRefs = { ...mr.diffRefs, headSha: mr.headSha };
	expect((await review.post("/api/sync", {})).status).toBe(200);
	expect(await review.end("pr_synced")).toMatchObject([
		{
			head_sha: "head-after-t",
			old_head_sha: "head",
			changed_lines: 1,
			files_lost_done: 1,
		},
	]);
});

test("a start that moved the review is a sync", async () => {
	const review = await setup({ syncedFrom: "the-old-head-of-the-pr" });
	await review.send("/api/state");
	await review.send("/api/state");
	expect(await review.end("pr_synced")).toMatchObject([
		{ old_head_sha: "the-old-head", head_sha: "head" },
	]);
});

test("the server adds size and importance to what the page saw", async () => {
	const review = await setup();
	const buildId = await review.makeFlows();
	const step = {
		build_id: buildId,
		group_id: null,
		flow_id: "f1",
		opened_by: null,
		hover_ms: null,
	};
	const ids = { first: "a".repeat(8), hover: "b".repeat(8) };
	const hover = (hover_count: number, hover_ms: number) =>
		review.observe("flows", [
			{
				...step,
				id: ids.hover,
				event: "section_viewed",
				step_id: "s2",
				view_action: "cardHover",
				hover_count,
				hover_ms,
			},
		]);
	await review.observe("layers", [
		{ id: ids.first, event: "diff_viewed", file: "app.ts" },
	]);
	// The page did not get the answer.
	await review.observe("layers", [
		{ id: ids.first, event: "diff_viewed", file: "app.ts" },
	]);
	await review.observe("flows", [
		{
			...step,
			event: "section_viewed",
			step_id: "s1",
			view_action: "full",
			hover_count: null,
		},
	]);
	await hover(1, 700);
	await hover(2, 1_500);
	await pause();
	const before = readEvents(review.path, "diff_viewed");
	expect(before).toMatchObject([
		{ mode: "layers", file: "app.ts", changed_lines: 1, importance: null },
	]);
	// The scores come after the work has started.
	await review.makeScores();
	expect(await review.end("diff_viewed")).toMatchObject([
		{ importance: 2, ranges: '[["app.ts","new",1,1,2]]' },
	]);
	expect(readEvents(review.path, "section_viewed")).toMatchObject([
		{ view_action: "full", file: "app.ts", files: '["app.ts"]', importance: 2 },
		{
			view_action: "cardHover",
			file: "api.ts",
			importance: 5,
			hover_count: 2,
			hover_ms: 1_500,
			is_test: 0,
		},
	]);
});

test("a changed score counts from then on", async () => {
	const review = await setup();
	await review.makeScores();
	await review.observe("files", [{ event: "diff_viewed", file: "app.ts" }]);
	await pause();
	const span = { side: "new", startLine: 1, endLine: 1 };
	const contest = await review.post("/api/importance/contest", {
		revisionKey: "head:base",
		path: "app.ts",
		fileIndex: 1,
		spanIndex: 0,
		expected: { ...span, score: 2, reason: "It sends data." },
		score: 4,
		reason: "It removes data.",
	});
	expect(contest.status).toBe(200);
	await review.observe("files", [{ event: "diff_viewed", file: "app.ts" }]);
	const rows = await review.end("diff_viewed");
	expect(rows.map(({ importance }) => importance)).toEqual([2, 4]);
});

test("a page with older code says nothing about the size", async () => {
	const review = await setup();
	await review.observe("files", [
		{ event: "diff_viewed", file: "app.ts", headSha: "an-older-head" },
	]);
	expect(await review.end("diff_viewed")).toMatchObject([
		{ head_sha: "an-older-hea", changed_lines: null, ranges: null },
	]);
});

test("refuses what it does not know", async () => {
	const review = await setup();
	const wrong = [
		{ event: "pr_approved" },
		{ event: "diff_viewed" },
		{ event: "time_spent", place: "moon", active_ms: -1 },
	] as never[];
	for (const each of wrong)
		expect((await review.observe("files", [each])).status).toBe(400);
});

test("marks in Code are events only when they change something", async () => {
	const review = await setup();
	await review.observe("files", [{ event: "diff_viewed", file: "app.ts" }]);
	await pause();
	const mark = (paths: string[], viewed: boolean) =>
		review.post("/api/progress", { viewedFiles: { paths, viewed } });
	await mark(["app.ts"], true);
	// From a second tab. `api.ts` has its mark from before.
	await mark(["app.ts", "api.ts"], true);
	await mark(["api.ts"], false);
	await review.post("/api/progress", { collapsedDiscussionIds: ["d1"] });
	expect(await review.end("file_marked_done")).toMatchObject([
		{ file: "app.ts", is_done: 1, was_opened: 1, mode: "files" },
		{ file: "api.ts", is_done: 0, was_opened: 0 },
	]);
});

test("marks in Flows are events for the steps, and for the files that they complete", async () => {
	const review = await setup();
	const buildId = await review.makeFlows();
	const mark = (stepIds: string[], viewed: boolean) =>
		review.post("/api/flows/viewed", { buildId, stepIds, viewed });
	await mark(["s1", "s2"], true);
	await mark(["s1"], true);
	await mark(["s2"], false);
	// A rebuild keeps the mark of the other step.
	await review.makeFlows();
	const steps = await review.end("section_marked_done");
	expect(steps).toHaveLength(3);
	expect(steps).toMatchObject([
		{ is_done: 1, mode: "flows", build_id: buildId, was_opened: 0 },
		{ is_done: 1 },
		{ step_id: "s2", is_done: 0, file: "api.ts" },
	]);
	expect(readEvents(review.path, "file_marked_done")).toMatchObject([
		{ file: "app.ts", is_done: 1, mode: "flows" },
		{ file: "api.ts", is_done: 0, mode: "flows" },
	]);
});

test("each event in Flows has its view, and a step of many flows is one event", async () => {
	const review = await setup();
	const buildId = await review.makeFlows();
	const chatId = await review.chatId();
	const inGroup = { build_id: buildId, group_id: "group f1", flow_id: null };
	const see = (flows_view: "single" | "grouped") =>
		review.observe(
			"flows",
			[
				{
					event: "section_viewed",
					...inGroup,
					step_id: "s1",
					view_action: "full",
					opened_by: "next",
					hover_count: null,
					hover_ms: null,
				},
				{
					event: "time_spent",
					...inGroup,
					place: "diff",
					active_ms: 2_000,
					file: null,
					step_ids: ["s1"],
					scroll_share: 1,
				},
			],
			true,
			flows_view,
		);
	const mark = (viewed: boolean) =>
		review.post("/api/flows/viewed", { buildId, stepIds: ["s1"], viewed });
	await see("single");
	await mark(true);
	await see("grouped");
	await mark(false);
	await review.post("/api/chat", { chatId, message: "One", tags: [] });
	await review.post("/api/approval", { action: "approve" });
	// Code has no view of Flows, also while the grouped one waits.
	await review.observe("files", [], true, "grouped");
	await review.post("/api/progress", {
		viewedFiles: { paths: ["app.ts"], viewed: true },
	});
	const marks = await review.end("section_marked_done");
	expect(marks).toMatchObject([
		{ is_done: 1, mode: "flows", flows_view: "single" },
		{ is_done: 0, mode: "flows", flows_view: "grouped" },
	]);
	const read = (event: EventName) => readEvents(review.path, event);
	expect(read("section_viewed")).toMatchObject([
		{ flows_view: "single", opened_by: "next" },
		{ flows_view: "grouped", group_id: "group f1", flow_id: null },
	]);
	expect(read("time_spent").at(-1)).toMatchObject({
		flows_view: "grouped",
		group_id: "group f1",
		flow_id: null,
		step_id: "s1",
	});
	for (const event of [
		"chat_message_sent",
		"chat_message_received",
		"pr_approved",
	] as const)
		expect(read(event)).toMatchObject([
			{ mode: "flows", flows_view: "grouped" },
		]);
	expect(read("file_marked_done").at(-1)).toMatchObject({
		file: "app.ts",
		mode: "files",
		flows_view: null,
	});
	expect(read("flows_generated")).toMatchObject([
		{ mode: null, flows_view: null },
	]);
});

test("a layer says which important code the user did not open", async () => {
	const review = await setup();
	await review.store.mutate((state) => {
		if (!state) throw new Error("No state");
		const files = ["api.ts", "app.ts", "bun.lock", "gone.ts"];
		const layer = { id: "l1", title: "All", tldr: "", files };
		return {
			...state,
			viewedFiles: [],
			layers: [{ ...layer, tldr: "All of it", done: false, stale: false }],
		};
	});
	await review.observe("layers", [{ event: "diff_viewed", file: "app.ts" }]);
	await pause();
	const mark = (done: boolean) =>
		review.post("/api/progress", { layerId: "l1", done });
	await mark(true);
	await mark(true);
	await pause();
	expect(readEvents(review.path, "layer_marked_done")).toMatchObject([
		{ important_lines: null, files_total: 2, files_done: 0 },
	]);
	await review.makeScores();
	expect(await review.end("layer_marked_done")).toMatchObject([
		{
			is_done: 1,
			layer_name: "All",
			changed_lines: 2,
			important_lines: 1,
			important_lines_done: 0,
			important_lines_opened: 0,
			important_lines_swept: 1,
			layer_files: '[["api.ts","swept",1,5],["app.ts","opened",1,2]]',
		},
	]);
});

test("the tab with the focus decides about the mode", async () => {
	const review = await setup();
	const chatId = await review.chatId();
	await review.observe("flows", [], false);
	await review.post("/api/chat", { chatId, message: "One", tags: [] });
	await review.observe("layers", []);
	await review.observe("overview", [], false);
	await review.post("/api/chat", { chatId, message: "Two", tags: [] });
	const sent = await review.end("chat_message_sent");
	expect(sent.map(({ mode }) => mode)).toEqual(["flows", "layers"]);
});

test("counts messages, and an answer in parts is one answer", async () => {
	const review = await setup();
	const chatId = await review.chatId();
	const ask = (message: string, tags: unknown[] = []) =>
		review.post("/api/chat", { chatId, message, tags });
	await ask("One", [
		{ kind: "file", path: "app.ts" },
		{ path: "app.ts", side: "new", startLine: 1, endLine: 1, hunk: "@@" },
		{ kind: "description", quote: "All" },
	]);
	review.agent.answer = "error";
	await ask("Two");
	await ask(" ");
	await ask("Three", [{ path: "" }]);
	const release = Promise.withResolvers<void>();
	review.agent.hold = release.promise;
	const running = ask("Four");
	await pause();
	// The chat is busy.
	await ask("Five");
	await review.post("/api/chat/cancel", { chatId });
	release.resolve();
	await running;
	await review.post("/api/chats", { kind: "review" });
	expect(await review.end("chat_message_sent")).toMatchObject([
		{
			chat_id: chatId,
			chat_kind: "review",
			user_messages: 1,
			agent_messages: 0,
			tagged_files: '["app.ts"]',
			tagged_ranges: 1,
		},
		{ user_messages: 2, agent_messages: 1, tagged_files: "[]" },
		{ user_messages: 3, agent_messages: 1 },
	]);
	expect(readEvents(review.path, "chat_message_received")).toMatchObject([
		{ status: "complete", user_messages: 1, agent_messages: 1 },
		{ status: "failed", user_messages: 2, agent_messages: 1 },
		{ status: "stopped", user_messages: 3, agent_messages: 1 },
	]);
	expect(readEvents(review.path, "chat_created")).toMatchObject([
		{ origin: "button" },
	]);
	// No text of a message, and no name of a chat.
	expect(await Bun.file(review.path).text()).not.toMatch(
		/Three|Four|One answer/,
	);
});

test("the one pager: its own chat, and an edit by a chat", async () => {
	const review = await setup();
	await review.flags.set("one-pager", true);
	await review.post("/api/one-pager/generate", {});
	const created = JSON.parse(
		(await review.post("/api/chats", { kind: "one-pager" })).text,
	);
	await review.post("/api/chats", { kind: "one-pager" });
	const ask = () =>
		review.post("/api/chat", {
			chatId: created.activeOnePagerChatId,
			message: "Make it short",
			tags: [],
		});
	await ask();
	review.agent.answer = "one-pager";
	review.agent.onePagerPath = onePagerLocation(review.onePagerDir).documentPath;
	await ask();
	const rows = await review.end("one_pager_generated");
	expect(rows.map(({ is_edit }) => is_edit)).toEqual([0, 1]);
	expect(readEvents(review.path, "chat_created")).toMatchObject([
		{ origin: "auto", chat_kind: "one-pager" },
		{ origin: "button" },
	]);
});

test("records a comment from its draft to the host", async () => {
	const review = await setup();
	await review.makeScores();
	const chatId = await review.chatId();
	await review.post("/api/chat", { chatId, message: "One", tags: [] });
	const place = { path: "api.ts", side: "new", startLine: 1, endLine: 1 };
	const draft = JSON.parse(
		(
			await review.post("/api/comments/draft", {
				selection: place,
				filePath: "api.ts",
			})
		).text,
	);
	const from = (path = "") => `/api/comments/${draft.id}${path}`;
	await review.post(from("/from-chat"), { chatId: "unknown" });
	await review.post(from("/from-chat"), { chatId });
	review.agent.answer = "error";
	await review.post(from("/from-chat"), { chatId });
	await review.post(from("/send"), {});
	// It is sent already.
	await review.post(from("/send"), {});
	const at = { draft_id: draft.id, file: "api.ts", side: "new", start_line: 1 };
	expect(await review.end("comment_opened")).toMatchObject([at]);
	expect(readEvents(review.path, "comment_from_chat_started")).toHaveLength(2);
	expect(readEvents(review.path, "comment_from_chat_ended")).toMatchObject([
		{ ...at, chat_id: chatId, status: "ok", comment_length: 8 },
		{ status: "failed", comment_length: null },
	]);
	expect(readEvents(review.path, "comment_sent")).toMatchObject([
		{ ...at, comment_length: 8, importance: 5 },
	]);
});

test("a comment that the host refused is not sent", async () => {
	const review = await setup({
		gitHost: {
			createDiscussion: () => Promise.reject(new Error("no")),
		},
	});
	const draft = JSON.parse(
		(
			await review.post("/api/comments/draft", {
				selection: { path: "api.ts", side: "new", startLine: 1, endLine: 1 },
				filePath: "api.ts",
			})
		).text,
	);
	await review.post(`/api/comments/${draft.id}/send`, {});
	expect(await review.end("comment_sent")).toEqual([]);
});

const ALL_TIME = { from: null, to: null, prs: null };

test("the dashboard has what happened a moment ago", async () => {
	const review = await setup();
	await review.send("/api/state");
	await review.observe("layers", [{ event: "diff_viewed", file: "app.ts" }]);
	const { status, text } = await review.post(
		"/api/analytics/dashboard",
		ALL_TIME,
	);
	expect(status).toBe(200);
	expect(JSON.parse(text)).toMatchObject({
		currentPr: "gitlab.example.com/group/project!42",
		isRecording: true,
		prs: [{ name: "Remove items", hasData: true }],
		general: { openedLines: 1 },
	});
	expect(
		(await review.post("/api/analytics/dashboard", { from: "today" })).status,
	).toBe(400);
});

test("exports and deletes, and the review goes on recording", async () => {
	const review = await setup();
	await review.send("/api/state");
	const file = await review.send("/api/analytics/export?names=hidden");
	expect(file.headers.get("content-disposition")).toContain("without-names");
	const bytes = Buffer.from(await file.arrayBuffer()).toString("latin1");
	expect(bytes).toStartWith("SQLite format 3");
	expect(bytes).not.toContain("Remove items");
	expect(
		(await review.post("/api/analytics/delete", { prs: null })).status,
	).toBe(204);
	expect(readEvents(review.path, "pr_opened")).toEqual([]);
	await review.observe("layers", [{ event: "diff_viewed", file: "app.ts" }]);
	// The PR has its name again.
	expect(await review.end("pr_opened")).toHaveLength(1);
	expect(readEvents(review.path, "diff_viewed")).toHaveLength(1);
});

test("there is no dashboard while the feature is off", async () => {
	const review = await setup();
	await review.flags.set("analytics", false);
	for (const path of ["dashboard", "delete"])
		expect((await review.post(`/api/analytics/${path}`, ALL_TIME)).status).toBe(
			404,
		);
	expect((await review.send("/api/analytics/export")).status).toBe(404);
	expect(existsSync(review.path)).toBe(false);
});

test("the dashboard says that the file is broken, and the review works", async () => {
	const dir = await mkdtemp(join(tmpdir(), "analytics-broken-"));
	cleanups.push(() => rm(dir, { recursive: true, force: true }));
	const path = join(dir, "analytics.db");
	await Bun.write(path, "no database ".repeat(100));
	const review = await setup({ path });
	await review.send("/api/state");
	const { status, text } = await review.post(
		"/api/analytics/dashboard",
		ALL_TIME,
	);
	expect([status, JSON.parse(text).error]).toEqual([
		500,
		expect.stringContaining("not a database"),
	]);
	expect((await review.send("/api/state")).status).toBe(200);
});
