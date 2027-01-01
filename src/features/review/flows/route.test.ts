import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeVcs } from "../../../../test/fakes/FakeVcs";
import {
	ANSWERS,
	added,
	FILES,
	REVISION_KEY,
	setupFlows,
	TOKEN,
} from "../../../../test/fakes/flowsReview";
import { ClaudeAgentAdapter } from "../../../adapters/agent/claude";
import { savePrompt } from "../../../adapters/prompts/loader";
import { writeImportanceResult } from "../importance";
import { createReviewRoutes } from "../routes";
import { createFlowsRoute } from "./route";
import type { Build, FlowsSnapshot } from "./schema";
import { FlowsStore } from "./store";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup(options?: Parameters<typeof setupFlows>[0]) {
	const review = await setupFlows(options);
	cleanups.push(review.cleanUp);
	return review;
}
const builds = async (response: Response): Promise<(Build | null)[]> =>
	[...(await response.text()).matchAll(/event: build\ndata: (.*)\n/g)].map(
		([, data]) => JSON.parse(data ?? "null"),
	);

test("needs the token and the flag", async () => {
	const { send } = await setup({ isOn: false });
	expect((await send("/api/flows")).status).toBe(404);
	for (const path of ["build", "observe", "stop", "viewed"])
		expect((await send(`/api/flows/${path}`, {})).status).toBe(404);
	const routes = createReviewRoutes({ token: TOKEN });
	const response = await routes(new Request("http://127.0.0.1/api/flows"));
	expect(response.status).toBe(401);
});

test("says how much work a build is, and starts nothing", async () => {
	const { get, asked } = await setup();
	expect(await get()).toMatchObject({
		file: null,
		build: null,
		// The lock file is not in it.
		size: { changedLines: 2, calls: 6 },
		wasRejected: false,
	});
	expect(asked).toEqual([]);
});

test("makes flows, sends each state, and saves the result", async () => {
	const { start, get, restart, flowsDir } = await setup();
	const states = await builds(await start());
	expect(states[0]).toMatchObject({ status: "running", content: null });
	expect(states.at(-1)).toBeNull();
	const { file, diff, build } = await get();
	expect(build).toBeNull();
	expect(file).toMatchObject({
		revision: { headSha: "head", mergeBaseSha: "base" },
		prompt: { preset: "default", version: 1 },
		agent: { agent: "claude", model: null, effort: null },
		flows: [{ id: "f1", name: "Remove" }],
	});
	expect(file?.steps.map(({ title }) => title)).toEqual([
		"Remove an item",
		"Send it",
		"Other changes",
	]);
	expect(diff).toHaveLength(3);
	const again: FlowsSnapshot = await (await restart()("/api/flows")).json();
	expect(again.file).toEqual(file);
	expect((await readdir(flowsDir)).sort()).toEqual([
		`diff-${file?.buildId}.json`,
		"flows.json",
		"runs",
	]);
});

test("a second start joins the build, and a new page watches it", async () => {
	const { start, send, until, hold, asked } = await setup();
	const release = hold("flow-1");
	const first = await start();
	await until(({ build }) => build?.status === "running" && !!build.content);
	const second = await start();
	const third = await send("/api/flows/observe", {});
	release();
	const [a, b, c] = await Promise.all([first, second, third].map(builds));
	expect(a?.at(-1)).toBeNull();
	// They start with the steps, and get the rest.
	expect(b?.[0]).toMatchObject({ content: { flows: [] } });
	expect(c).toEqual(b ?? []);
	expect(asked.filter((name) => name === "plan")).toHaveLength(1);
});

test("refuses a build for another revision", async () => {
	const { send, asked } = await setup();
	const body = { revisionKey: "old:base" };
	expect((await send("/api/flows/build", body)).status).toBe(409);
	expect(asked).toEqual([]);
});

test("Stop during each kind of work leaves the old flows", async () => {
	for (const name of ["steps-1", "plan", "flow-1", "texts-1"]) {
		const { start, send, get, hold, asked } = await setup();
		await builds(await start());
		const old = (await get()).file;
		asked.length = 0;
		const release = hold(name);
		const watching = start().then(builds);
		while (!asked.includes(name)) await Bun.sleep(2);
		expect((await send("/api/flows/stop", {})).status).toBe(204);
		expect((await watching).at(-1)).toBeNull();
		release();
		await Bun.sleep(5);
		expect((await get()).file).toEqual(old);
		// Also with no build.
		expect((await send("/api/flows/stop", {})).status).toBe(204);
	}
});

test("a mark during the build stays in the saved flows", async () => {
	const { start, send, get, until, hold, store } = await setup();
	const release = hold("texts-1");
	const watching = start().then(builds);
	const { build } = await until(
		({ build }) => build?.status === "running" && !!build.content,
	);
	if (build?.status !== "running") throw new Error("Expected a build");
	const { buildId } = build;
	const mark = (stepIds: string[], viewed: boolean) =>
		send("/api/flows/viewed", { buildId, stepIds, viewed });
	const marked = await (await mark(["s1"], true)).json();
	expect(Object.keys(marked.viewed)).toEqual(["s1"]);
	expect(marked.viewedFiles).toEqual(["api.ts", "app.ts"]);
	release();
	await watching;
	const { file } = await get();
	expect(file?.buildId).toBe(buildId);
	expect(file?.viewed).toEqual(marked.viewed);
	// The same ID works after the build, and the file loses its mark with its step.
	expect((await (await mark(["s1"], false)).json()).viewedFiles).toEqual([
		"api.ts",
	]);
	expect((await store.read())?.viewedFiles).toEqual(["api.ts"]);
	expect((await get()).file?.viewed).toEqual({});
});

test("two marks at one time are both saved, and one of an old build is refused", async () => {
	const { start, send, get } = await setup();
	await builds(await start());
	const buildId = (await get()).file?.buildId;
	const mark = (id: string, build = buildId) =>
		send("/api/flows/viewed", { buildId: build, stepIds: [id], viewed: true });
	await Promise.all([mark("s1"), mark("s2")]);
	expect(Object.keys((await get()).file?.viewed ?? {}).sort()).toEqual([
		"s1",
		"s2",
	]);
	expect((await mark("s3", "old")).status).toBe(409);
});

test("Retry asks only for what failed", async () => {
	const answers = { ...ANSWERS };
	delete answers["texts-1"];
	delete answers["flow-1"];
	const { start, get, asked } = await setup({ answers });
	await builds(await start());
	expect((await get()).file?.leftOutFlows).toEqual([
		{ name: "Remove", reason: "failed" },
	]);
	asked.length = 0;
	Object.assign(answers, ANSWERS);
	await builds(await start());
	expect(asked.sort()).toEqual(["flow-1", "texts-1"]);
	expect((await get()).file?.flows).toHaveLength(1);
	// This build was complete, so the next one asks everything again.
	asked.length = 0;
	await builds(await start());
	expect(asked).toHaveLength(4);
});

test("a failed build says why, and Stop closes the message", async () => {
	const { start, send, get } = await setup({
		agent: {
			preflight: async () => {
				throw new Error("claude is not installed");
			},
			run: () => {
				throw new Error("must not run");
			},
		},
	});
	const failure = { kind: "agent", detail: "claude is not installed" };
	expect((await builds(await start())).at(-1)).toEqual({
		status: "failed",
		failure,
	} as Build);
	expect((await get()).build).toMatchObject({ status: "failed" });
	await send("/api/flows/stop", {});
	expect((await get()).build).toBeNull();
});

test("a sync ends the build, and the old flows are out of date", async () => {
	const { start, send, get, hold, asked } = await setup(moved());
	await builds(await start());
	asked.length = 0;
	hold("steps-1");
	const watching = start().then(builds);
	while (!asked.includes("steps-1")) await Bun.sleep(2);
	expect((await send("/api/sync", {})).status).toBe(200);
	expect((await watching).at(-1)).toMatchObject({
		status: "failed",
		failure: { kind: "pr-changed" },
	});
	const { outOfDate, file } = await get();
	expect(outOfDate).toBe(true);
	// Its marks say nothing about the files of the new revision.
	const response = await send("/api/flows/viewed", {
		buildId: file?.buildId,
		stepIds: ["s1"],
		viewed: true,
	});
	expect((await response.json()).viewedFiles).not.toContain("app.ts");
});

/** The review after new commits. `fetched` holds the sync in its middle. */
const moved = (fetched: Promise<void> = Promise.resolve()) => ({
	vcs: new (class extends FakeVcs {
		override async fetchRef(...input: Parameters<FakeVcs["fetchRef"]>) {
			await fetched;
			return super.fetchRef(...input);
		}
	})(),
	fetchMr: async () => ({
		iid: 42,
		projectPath: "group/project",
		title: "Remove items",
		webUrl: "https://gitlab.example.com/group/project/-/merge_requests/42",
		sourceBranch: "remove",
		targetBranch: "main",
		headSha: "new-head",
		diffRefs: { baseSha: "base", startSha: "base", headSha: "new-head" },
	}),
});

test("a build that starts during a sync waits for it, and is then refused", async () => {
	const { promise, resolve } = Promise.withResolvers<void>();
	const { send, get, asked } = await setup(moved(promise));
	const syncing = send("/api/sync", {});
	await Bun.sleep(5);
	const starting = send("/api/flows/build", { revisionKey: REVISION_KEY });
	await Bun.sleep(5);
	resolve();
	expect((await syncing).status).toBe(200);
	expect((await starting).status).toBe(409);
	expect((await get()).build).toBeNull();
	expect(asked).toEqual([]);
});

test("the last of two marks at one time decides about their file", async () => {
	const { start, get, flowsDir, state } = await setup({
		expandedDiff: [
			added("app.ts", ["export const a = 1;", "export const b = 2;"]),
		],
		answers: {
			"steps-1": {
				steps: [1, 2].map((line) => ({
					title: `Line ${line}`,
					ranges: [
						{ path: "app.ts", side: "new", startLine: line, endLine: line },
					],
				})),
			},
		},
	});
	await builds(await start());
	const buildId = (await get()).file?.buildId;
	let viewedFiles: string[] = [];
	let isFirst = true;
	const route = createFlowsRoute({
		dir: flowsDir,
		isEnabled: async () => true,
		readState: async () => state,
		betweenSyncs: (task) => task(),
		changeViewedFiles: async (change) => {
			// The first request is slow.
			const wait = isFirst ? 20 : 0;
			isFirst = false;
			await Bun.sleep(wait);
			viewedFiles = change({ ...state, viewedFiles });
			return viewedFiles;
		},
		finalDiff: () => [],
		ignore: [],
		readBase: async () => null,
		diffBetween: async () => [],
		choosePrompt: () => Promise.reject(new Error("not used")),
		analyse: async () => ({ status: "none", reason: "failed" }),
		timeoutSeconds: 10,
		onMarked: () => {},
		onBuildEnd: () => {},
	});
	const url = new URL("http://127.0.0.1/api/flows/viewed");
	await Promise.all(
		["s1", "s2"].map((id) =>
			route.handle(
				new Request(url, {
					method: "POST",
					body: JSON.stringify({ buildId, stepIds: [id], viewed: true }),
				}),
				url,
			),
		),
	);
	expect(viewedFiles).toEqual(["app.ts"]);
});

test("a build that stops while it saves leaves the old flows", async () => {
	const dir = await mkdtemp(join(tmpdir(), "flows-store-"));
	cleanups.push(() => rm(dir, { recursive: true, force: true }));
	const { start, get } = await setup();
	await builds(await start());
	const { file, diff } = await get();
	if (!file || !diff) throw new Error("Expected flows");
	const store = new FlowsStore(dir);
	const { signal } = new AbortController();
	await store.save({ file, diff }, signal);
	const stop = new AbortController();
	const saving = store.save(
		{ file: { ...file, buildId: "next" }, diff },
		stop.signal,
	);
	stop.abort();
	await expect(saving).rejects.toThrow();
	expect((await store.read())?.file.buildId).toBe(file.buildId);
	expect((await readdir(dir)).sort()).toEqual([
		`diff-${file.buildId}.json`,
		"flows.json",
	]);
});

test("keeps a file that it cannot read, and says so", async () => {
	const { flowsDir, get, start } = await setup();
	await Bun.write(join(flowsDir, "flows.json"), '{"version":2}');
	expect(await get()).toMatchObject({ file: null, wasRejected: true });
	expect((await readdir(flowsDir))[0]).toStartWith("flows.json.rejected-");
	await builds(await start());
	expect(await get()).toMatchObject({ wasRejected: false });
});

test("no agent process stays after Stop or after the end of the server", async () => {
	const dir = await mkdtemp(join(tmpdir(), "flows-agent-"));
	cleanups.push(() => rm(dir, { recursive: true, force: true }));
	const binary = join(dir, "claude");
	const pids = join(dir, "pids");
	await Bun.write(
		binary,
		`#!/bin/sh\n[ "$1" = "--version" ] && exit 0\necho $$ >> ${pids}\nexec sleep 60\n`,
	);
	await Bun.$`chmod +x ${binary}`;
	const shutdown = new AbortController();
	const { start, send } = await setup({
		agent: new ClaudeAgentAdapter({ binary }),
		shutdown: shutdown.signal,
	});
	const stops = [
		async () => void (await send("/api/flows/stop", {})),
		() => shutdown.abort(),
	];
	for (const stop of stops) {
		await rm(pids, { force: true });
		const watching = start().then(builds);
		const running = async () =>
			(await Bun.file(pids).exists())
				? (await Bun.file(pids).text()).trim().split("\n").map(Number)
				: [];
		while ((await running()).length < 2) await Bun.sleep(5);
		await stop();
		await watching;
		await Bun.sleep(50);
		for (const pid of await running())
			expect(() => process.kill(pid, 0)).toThrow();
	}
});

/** The new commits have the same code, on the same base. */
class SameCode extends FakeVcs {
	constructor(private readonly hasOldCommits = true) {
		super({ mergeBase: "base" });
	}
	override async diffRange(_root: string, from: string, to: string) {
		if (from === "base" && to === "new-head") return FILES;
		if (!this.hasOldCommits) throw new Error("bad object head");
		return [];
	}
}

/** The review after the sync, with a mark in its old flows. */
async function rebuilt(hasOldCommits: boolean) {
	const review = await setup({ ...moved(), vcs: new SameCode(hasOldCommits) });
	const { send, get, start, store } = review;
	await builds(await start());
	const old = (await get()).file;
	await send("/api/flows/viewed", {
		buildId: old?.buildId,
		stepIds: ["s1"],
		viewed: true,
	});
	expect((await send("/api/sync", {})).status).toBe(200);
	// The sync took the marks of the files away.
	await store.mutate((state) => {
		if (!state) throw new Error("Expected a review");
		return { ...state, viewedFiles: ["mine.ts"] };
	});
	const build = async () => {
		const body = { revisionKey: "new-head:base" };
		expect((await send("/api/flows/build", body)).status).toBe(204);
		return builds(await send("/api/flows/observe", {}));
	};
	return { ...review, old, build };
}

test("a rebuild keeps the marks of the same code, and marks its files", async () => {
	const { get, build, old } = await rebuilt(true);
	expect((await get()).outOfDate).toBe(true);
	await build();
	const { file, outOfDate, viewedFiles } = await get();
	expect(outOfDate).toBe(false);
	expect(file?.buildId).not.toBe(old?.buildId);
	expect(Object.keys(file?.viewed ?? {})).toEqual(["s1"]);
	expect(file?.lostMarks).toBe(false);
	expect(viewedFiles).toEqual(["mine.ts", "app.ts"]);
});

test("says that the marks are lost when git no longer has the old commits", async () => {
	const { get, send, build } = await rebuilt(false);
	await build();
	const { file, viewedFiles } = await get();
	expect(file).toMatchObject({ viewed: {}, lostMarks: true });
	expect(viewedFiles).toEqual(["mine.ts"]);
	// After the next mark, the user knows it. It does not come back with no mark.
	for (const viewed of [true, false])
		await send("/api/flows/viewed", {
			buildId: file?.buildId,
			stepIds: ["s1"],
			viewed,
		});
	expect((await get()).file).toMatchObject({ viewed: {}, lostMarks: false });
});

test("a rebuild that fails keeps the old flows, their marks and their scores", async () => {
	const answers: Record<string, unknown> = { ...ANSWERS };
	const { start, send, get, flowsDir } = await setup({
		...moved(),
		vcs: new SameCode(),
		answers,
	});
	await builds(await start());
	const buildId = (await get()).file?.buildId;
	await send("/api/flows/viewed", { buildId, stepIds: ["s1"], viewed: true });
	const files = [{ path: "app.ts", spans: [] }];
	await writeImportanceResult(join(flowsDir, "importance.json"), {
		version: 1,
		revision: { headSha: "head", mergeBaseSha: "base" },
		status: "ready",
		error: null,
		files,
		generatedAt: "",
	});
	// They are for flows that are out of date only.
	expect((await get()).oldScores).toBeNull();
	await send("/api/sync", {});
	expect((await get()).oldScores).toEqual(files);
	delete answers["steps-1"];
	const { revision } = (await get()).file ?? {};
	await send("/api/flows/build", { revisionKey: "new-head:base" });
	await builds(await send("/api/flows/observe", {}));
	const after = await get();
	expect(after.build?.status).toBe("failed");
	expect(after.file).toMatchObject({ buildId, revision });
	expect(Object.keys(after.file?.viewed ?? {})).toEqual(["s1"]);
	expect(after.oldScores).toEqual(files);
});

test("says when the Flows prompt is another one than that of the flows", async () => {
	const { start, get, dir } = await setup();
	await builds(await start());
	expect((await get()).promptChanged).toBe(false);
	await savePrompt("review-flows", {
		preset: "default",
		text: "Make two flows",
		dir: join(dir, "prompts"),
	});
	expect(await get()).toMatchObject({ promptChanged: true, outOfDate: false });
});
