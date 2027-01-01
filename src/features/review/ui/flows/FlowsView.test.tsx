import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { act, useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { FakeVcs } from "../../../../../test/fakes/FakeVcs";
import { ANSWERS, setupFlows } from "../../../../../test/fakes/flowsReview";
import { withMockFetch } from "../../../../../test/fakes/mockFetch";
import { writeImportanceResult } from "../../importance";
import type { Draft } from "../../state";
import type { DiffLineSelection } from "../diff/types";
import type { FlowsHost } from "./context";
import { FlowsView } from "./FlowsView";
import { useFlows } from "./use-flows";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
const cleanups: (() => Promise<void> | void)[] = [];
beforeEach(() => sessionStorage.clear());
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
	globalThis.fetch = realFetch;
});

const place = (path: string, line: number) => ({ path, line });
/** Two flows. The second one is only the way back. */
const TWO_FLOWS = {
	...ANSWERS,
	plan: {
		flows: ["Remove", "Undo"].map((name) => ({
			name,
			start: place("app.ts", 1),
			places: [place("app.ts", 1)],
			result: "Gone",
		})),
		behaviours: [],
	},
	"flow-2": {
		stops: [
			{ step: "s2", note: "Comes back", at: place("api.ts", 1), next: null },
			{ step: "s1", note: "Shows it", at: place("app.ts", 1) },
		],
	},
	"gap-2-1": { chain: [{ step: "s2", line: place("api.ts", 1) }] },
};

/** The page of a real server with a false agent. */
async function open(
	options: Parameters<typeof setupFlows>[0] = {},
	hostChange: Partial<FlowsHost> = {},
	/** The PR has commits that the review does not have. */
	hasNewCommits = false,
) {
	const review = await setupFlows(options);
	cleanups.push(review.cleanUp);
	/** Paths that answer with an error. */
	const broken = new Set<string>();
	globalThis.fetch = withMockFetch(async (input, init) => {
		const url = new URL(String(input), "http://127.0.0.1");
		if (broken.has(url.pathname))
			return Response.json({ error: "No space left" }, { status: 500 });
		if (url.pathname === "/api/file") return new Response("one line\n");
		const { body } = init ?? {};
		return review.send(
			`${url.pathname}${url.search}`,
			body === undefined ? undefined : JSON.parse(String(body)),
		);
	});
	const seen = {
		viewedFiles: [] as string[],
		comments: [] as DiffLineSelection[],
		openedInCode: [] as (string | undefined)[],
		rebuilds: 0,
	};
	const Page = () => {
		const [summaryOpen, setSummaryOpen] = useState(false);
		const flows = useFlows(
			"test-token",
			true,
			"head:base",
			useCallback((paths: string[]) => {
				seen.viewedFiles = paths;
			}, []),
		);
		return (
			<FlowsView
				flows={flows}
				hasNewCommits={hasNewCommits}
				isSyncing={false}
				onRebuild={() => {
					seen.rebuilds++;
					flows.create();
				}}
				host={{
					token: "test-token",
					comments: {
						drafts: [],
						discussions: [],
						onLineSelection: () => {},
						onCommentSelection: (selection) => seen.comments.push(selection),
					},
					importance: {
						status: "running",
						files: [],
						canRetry: false,
						retry: () => {},
					},
					largeFileLineThreshold: 800,
					diffMode: "inline",
					onDiffModeChange: () => {},
					summaryOpen,
					onSummaryOpenChange: setSummaryOpen,
					onContestImportance: () => {},
					onOpenCode: (path) => seen.openedInCode.push(path),
					...hostChange,
				}}
			/>
		);
	};
	const mount = () => {
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		act(() => root.render(<Page />));
		let isOpen = true;
		const close = () => {
			if (!isOpen) return;
			isOpen = false;
			act(() => root.unmount());
			container.remove();
		};
		cleanups.push(close);
		return { container, close };
	};
	let page = mount();
	const text = () => page.container.textContent ?? "";
	const until = async (isReady: () => boolean) => {
		for (let tries = 0; !isReady(); tries++) {
			if (tries > 400) throw new Error(`Not there: ${text()}`);
			await act(() => Bun.sleep(3));
		}
	};
	return {
		...review,
		broken,
		seen,
		text,
		until,
		untilText: (wanted: string) => until(() => text().includes(wanted)),
		all: (selector: string) => [
			...page.container.querySelectorAll<HTMLElement>(selector),
		],
		press: (name: string) => {
			const button = [...page.container.querySelectorAll("button")].find(
				(each) =>
					(each.getAttribute("aria-label") ?? each.textContent)?.includes(name),
			);
			if (!button) throw new Error(`No button ${name}: ${text()}`);
			act(() => button.click());
		},
		key: (key: string, target: Element = document.body) =>
			act(() => {
				target.dispatchEvent(
					new window.KeyboardEvent("keydown", { key, bubbles: true }),
				);
			}),
		/** The step that is open. */
		step: () =>
			page.container.querySelector("[aria-label='Open step'] h2")?.textContent,
		reload: () => {
			page.close();
			page = mount();
		},
	};
}

test("says how large the work is, and shows only the progress until the first flow", async () => {
	const { untilText, press, text, hold, until, asked, all } = await open();
	await untilText("2 changed lines. About 6 calls to the agent.");
	expect(asked).toEqual([]);
	const release = hold("flow-1");
	press("Create flows");
	await untilText("Texts 1 of 1");
	expect(text()).toContain("Steps 1 of 1");
	expect(text()).toContain("Flows 0 of 1");
	expect(all("table")).toEqual([]);
	release();
	await until(() => all("table").length > 0);
	expect(text()).toContain("Stop 1 of 2");
});

test("a flow that comes later opens nothing and moves no tab", async () => {
	const { untilText, press, hold, step, key, all, until } = await open({
		answers: TWO_FLOWS,
	});
	const release = hold("flow-2");
	await untilText("Create flows");
	press("Create flows");
	await untilText("Stop 1 of 2");
	key("j");
	expect(step()).toContain("Send");
	const tabs = () => all("[role=tab]").map((tab) => tab.textContent);
	expect(tabs()).toEqual(["Remove"]);
	release();
	await until(() => tabs().length === 2);
	expect(tabs()).toEqual(["Remove", "Undo"]);
	expect(step()).toContain("Send");
	// The end of the build does not move it either.
	await until(() => all("[aria-label='Making flows']").length === 0);
	expect(step()).toContain("Send");
});

test("with Grouped flows, the flows join at the end of the build, and the stop stays", async () => {
	const { untilText, press, hold, step, key, all, text, until } = await open(
		{ answers: TWO_FLOWS },
		{ groupsFlows: true },
	);
	const cards = () => all("[data-graph-node]").length;
	const progress = () =>
		all("[aria-label='Flows and steps'] [role=progressbar]")[0]?.ariaLabel;
	const release = hold("flow-2");
	await untilText("Create flows");
	press("Create flows");
	await until(() => all("[aria-label='Stops of Remove'] li").length === 2);
	key("v");
	key("j");
	release();
	await until(() => all("[aria-label='Making flows']").length === 0);
	// Both flows have the same two steps.
	await until(() => cards() === 2);
	expect(all("[aria-label='Follow one flow'] button")).toHaveLength(2);
	expect(step()).toContain("Send it");
	expect(progress()).toBe("Stop 2 of 2. 1 of 2 steps left in this flow.");
	expect(text()).toContain("Whole group");
	key("b");
	expect(step()).toContain("Remove an item");
});

test("moves with the keys, but not while the user types", async () => {
	const { untilText, press, key, step, all, text, until } = await open({
		answers: TWO_FLOWS,
	});
	await untilText("Create flows");
	press("Create flows");
	await until(() => all("[role=tab]").length === 2);
	expect(step()).toContain("Remove an item");
	key("k");
	expect(step()).toContain("Remove an item");
	const [search] = all("input");
	if (!search) throw new Error("Expected a search");
	key("j", search);
	expect(step()).toContain("Remove an item");
	key("n");
	expect(step()).toContain("Send it");
	expect(text()).toContain("1 of 2 steps left in this flow");
	key("j");
	expect(text()).toContain("Comes back");
	expect(text()).toContain("Stop 1 of 2");
	key("b");
	expect(step()).toContain("Send it");
});

test("a mark shows at once, reaches the file, and goes back when it is not saved", async () => {
	const { untilText, press, key, text, seen, broken, get } = await open();
	await untilText("Create flows");
	press("Create flows");
	await untilText("2 of 2 steps left");
	key("v");
	expect(text()).toContain("1 of 2 steps left");
	for (let tries = 0; seen.viewedFiles.length === 0 && tries < 200; tries++)
		await act(() => Bun.sleep(3));
	expect(seen.viewedFiles).toEqual(["api.ts", "app.ts"]);
	broken.add("/api/flows/viewed");
	key("v");
	expect(text()).toContain("2 of 2 steps left");
	await untilText("The mark was not saved: No space left");
	expect(text()).toContain("1 of 2 steps left");
	expect(Object.keys((await get()).file?.viewed ?? {})).toEqual(["s1"]);
});

test("a reload shows the running build, and later the same place", async () => {
	const { untilText, press, hold, reload, key, step, all, until } =
		await open();
	const release = hold("texts-1");
	await untilText("Create flows");
	press("Create flows");
	await untilText("Stop 1 of 2");
	reload();
	await untilText("Texts 0 of 1");
	release();
	await until(() => all("[aria-label='Making flows']").length === 0);
	key("j");
	expect(step()).toContain("Send it");
	reload();
	await untilText("Stop 2 of 2");
	expect(step()).toContain("Send it");
});

test("Stop returns to the first page, and a failed build says why", async () => {
	const answers: Record<string, unknown> = { ...ANSWERS };
	delete answers["steps-1"];
	const { untilText, press, hold } = await open({ answers });
	const release = hold("steps-1");
	await untilText("Create flows");
	press("Create flows");
	await untilText("Steps 0 of 1");
	press("Stop");
	await untilText("Create flows");
	release();
	press("Create flows");
	await untilText("The agent could not make the steps.");
	Object.assign(answers, ANSWERS);
	press("Retry");
	await untilText("Stop 1 of 2");
});

test("a comment has the path and the line of the full diff", async () => {
	const draft: Draft = {
		id: "d1",
		body: "Is this safe?",
		selection: { path: "app.ts", side: "new", startLine: 1, endLine: 1 },
		filePath: "app.ts",
		status: "draft",
		error: null,
		postedDiscussionId: null,
		staleSince: null,
	};
	const comments: DiffLineSelection[] = [];
	const { untilText, press, all, text } = await open(
		{},
		{
			comments: {
				drafts: [draft],
				discussions: [],
				onCommentSelection: (selection) => comments.push(selection),
			},
		},
	);
	await untilText("Create flows");
	press("Create flows");
	await untilText("2 of 2 steps left");
	expect(text()).toContain("Is this safe?");
	const [comment] = all(".line-actions button");
	act(() => {
		comment?.dispatchEvent(
			new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
		);
	});
	expect(comments).toEqual([
		{
			path: "app.ts",
			side: "new",
			startLine: 1,
			endLine: 1,
			hunk: "@@ -0,0 +1,1 @@",
		},
	]);
});

test("a PR with no flow says why, and leads to Code", async () => {
	const { untilText, press, seen, text } = await open({
		answers: {
			...ANSWERS,
			"flow-1": {
				stops: [{ step: "s1", note: "All of it", at: place("app.ts", 1) }],
			},
		},
	});
	await untilText("Create flows");
	press("Create flows");
	await untilText("This PR has no flows.");
	await untilText("One step has all of it:Remove");
	expect(text()).toContain("There are no links from the code");
	expect(text()).not.toContain("arrows");
	press("Open Code");
	expect(seen.openedInCode).toEqual([undefined]);
});

const NEW_MR = {
	iid: 42,
	projectPath: "group/project",
	title: "Remove items",
	webUrl: "https://gitlab.example.com/group/project/-/merge_requests/42",
	sourceBranch: "remove",
	targetBranch: "main",
	headSha: "new-head",
	diffRefs: { baseSha: "base", startSha: "base", headSha: "new-head" },
};

test("flows of an old revision are only to read, and keep their scores", async () => {
	const { untilText, press, text, send, flowsDir, reload, all } = await open(
		{ vcs: new FakeVcs(), fetchMr: async () => NEW_MR },
		{
			importance: {
				status: "ready",
				files: [],
				canRetry: false,
				retry: () => {},
			},
		},
	);
	await untilText("Create flows");
	press("Create flows");
	await untilText("2 of 2 steps left");
	await writeImportanceResult(join(flowsDir, "importance.json"), {
		version: 1,
		revision: { headSha: "head", mergeBaseSha: "base" },
		status: "ready",
		error: null,
		generatedAt: "",
		files: [
			{
				path: "app.ts",
				spans: [
					{
						side: "new",
						startLine: 1,
						endLine: 1,
						score: 5,
						reason: "The item goes away for good",
					},
				],
			},
		],
	});
	expect(all(".line-actions button").length).toBeGreaterThan(0);
	expect(text()).not.toContain("Out of date");
	expect((await send("/api/sync", {})).status).toBe(200);
	reload();
	await untilText("Out of date. The review has newer commits");
	expect(text()).toContain("Stop 1 of 2");
	expect(all(".line-actions button")).toEqual([]);
	expect(all("[aria-label*='Importance 5']").length).toBeGreaterThan(0);
});

test("a newer commit in the PR shows, and Rebuild keeps the old flows until the end", async () => {
	const { untilText, press, text, hold, seen, step, key, until, all } =
		await open({}, {}, true);
	await untilText("Create flows");
	expect(text()).not.toContain("Out of date");
	press("Create flows");
	await untilText("Out of date. The PR has newer commits.");
	key("v");
	await untilText("1 of 2 steps left");
	// The review is still on the revision of the flows, so comments work.
	expect(all(".line-actions button").length).toBeGreaterThan(0);
	const release = hold("texts-1");
	press("Rebuild");
	expect(seen.rebuilds).toBe(1);
	await untilText("Texts 0 of 1");
	key("j");
	expect(step()).toContain("Send it");
	expect(text()).not.toContain("Out of date");
	release();
	await until(() => all("[aria-label='Making flows']").length === 0);
	expect(text()).toContain("1 of 2 steps left");
});
