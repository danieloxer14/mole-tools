import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import {
	CONTENT,
	openFlowsPage,
	score,
	scored,
} from "../../../../../test/fakes/flowsPage";
import { FeatureFlagStore } from "../../../../adapters/feature-flags/store";
import type { FileDiff } from "../../../../ports/vcs";
import {
	type ParsedFileDiff,
	parseFileDiffs,
} from "../../../../shared/diff-parse";
import type { Observation, Observations } from "../../analytics/observations";
import { createReviewRoutes } from "../../routes";
import { ReviewStateSchema } from "../../state";
import { ReviewStore } from "../../store";
import { DiffView } from "../components/DiffView";
import { type FlowsScreen, Observer, type ShownCode } from "./observer";
import { ObserverContext } from "./use-observer";

/** If the parts of the page tell the observer what they draw. */

class FakeObserver extends Observer {
	readonly drawn: string[] = [];
	readonly log: string[] = [];
	flowsNow: FlowsScreen | null = null;
	constructor() {
		super({
			page: { now: () => 0, isVisible: () => true, hasFocus: () => true },
			time: () => 0,
			scrollShare: () => null,
			send: () => {},
			onView: () => {},
			storage: { getItem: () => null, setItem: () => {} },
		});
	}
	override showFlows(flows: FlowsScreen | null) {
		this.flowsNow = flows;
	}
	override showCode(code: ShownCode) {
		const name = "file" in code ? code.file : code.stepId;
		this.drawn.push(name);
		return () => void this.drawn.splice(this.drawn.indexOf(name), 1);
	}
	override hover(stepId: string, action: string) {
		this.log.push(`${action} ${stepId}`);
		return () => void this.log.push(`end ${stepId}`);
	}
}
const close: (() => void)[] = [];
let observer: FakeObserver;
beforeEach(() => {
	window.sessionStorage.clear();
	observer = new FakeObserver();
});
afterEach(() => {
	for (const each of close.splice(0)) each();
});
const openPage = (...args: Parameters<typeof openFlowsPage>) => {
	const page = openFlowsPage(args[0], args[1], observer);
	close.push(() => page.close());
	return page;
};

test("Flows tells the open step, its flow, its open tests and the graph", () => {
	const page = openPage();
	expect(observer.drawn).toEqual(["button"]);
	expect(observer.flowsNow).toEqual({
		buildId: "b1",
		stepId: "button",
		groupId: null,
		flowId: "f1",
		openedBy: "start",
		showsGraph: false,
	});
	page.key("j");
	expect(observer.drawn).toEqual(["store"]);
	page.key("x");
	expect(observer.drawn.toSorted()).toEqual(["store", "store.test"]);
	page.key("x");
	page.key("g");
	expect(observer.flowsNow).toMatchObject({
		stepId: "store",
		showsGraph: true,
	});
	page.key("g");
	page.close();
	expect(observer.drawn).toEqual([]);
	expect(observer.flowsNow).toBeNull();
});

test("the grouped view tells the group, and the flow that the user follows in it", () => {
	const stops = (...steps: string[]) =>
		steps.map((step) => ({ step, note: `At ${step}`, way: null }));
	const page = openPage(
		{
			flows: [
				{ id: "f1", name: "Save", stops: stops("button", "store", "text") },
				{ id: "f2", name: "Choose", stops: stops("menu", "store", "text") },
				{ id: "f3", name: "Alone", stops: stops("clock", "lonely") },
			],
		},
		{ groupsFlows: true },
	);
	const now = () => {
		const { stepId, groupId, flowId, openedBy } = observer.flowsNow ?? {};
		return [stepId, groupId, flowId, openedBy];
	};
	expect(now()).toEqual(["button", "group f1", null, "start"]);
	page.key("j");
	page.press(page.find("[aria-label='Follow one flow'] button", "Choose"));
	expect(now()[1]).toBe("group f1");
	expect(now().slice(2)).toEqual(["f2", "tab"]);
	page.key("g");
	expect(observer.flowsNow).toMatchObject({
		showsGraph: true,
		groupId: "group f1",
		flowId: "f2",
	});
});

test("the flag can change while a step is open, and the step stays", () => {
	const stops = (...steps: string[]) =>
		steps.map((step) => ({ step, note: `At ${step}`, way: null }));
	const page = openPage(
		{
			flows: [
				{ id: "f1", name: "Save", stops: stops("button", "store", "text") },
				{ id: "f2", name: "Choose", stops: stops("menu", "store", "text") },
			],
		},
		{ groupsFlows: true },
	);
	page.key("j");
	expect(observer.flowsNow).toMatchObject({
		stepId: "menu",
		groupId: "group f1",
		flowId: null,
	});
	page.setHost({ groupsFlows: false });
	expect(observer.flowsNow).toMatchObject({
		stepId: "menu",
		groupId: null,
		flowId: "f2",
	});
	// With no move between, the user is on the path of the group again.
	page.setHost({ groupsFlows: true });
	expect(observer.flowsNow).toMatchObject({
		stepId: "menu",
		groupId: "group f1",
		flowId: null,
	});
});

test("a flow that is alone, and the list of important changes, have no group", async () => {
	const stops = (...steps: string[]) =>
		steps.map((step) => ({ step, note: `At ${step}`, way: null }));
	const page = openPage(
		{
			flows: [{ id: "f3", name: "Alone", stops: stops("button", "store") }],
		},
		{ groupsFlows: true, importance: scored(score("lonely.ts", 5)) },
	);
	expect(observer.flowsNow).toMatchObject({ groupId: null, flowId: "f3" });
	page.key("j");
	page.key("j");
	expect(observer.flowsNow).toMatchObject({
		stepId: "lonely",
		groupId: null,
		flowId: null,
		openedBy: "next",
	});
});

test("a step that starts closed is not on the screen until it opens", () => {
	const page = openPage({}, { largeFileLineThreshold: 0 });
	expect(observer.drawn).toEqual([]);
	page.press(page.find("button", "Expand diff"));
	expect(observer.drawn).toEqual(["button"]);
});

test("a PR with no flow has no open step", () => {
	openPage({ flows: [], steps: CONTENT.steps.slice(0, 1), links: [] });
	expect(observer.flowsNow).toBeNull();
});

test("a preview says where it came from, and when it ends", async () => {
	const page = openPage();
	page.key("j");
	page.pointAt(page.card("clock"));
	// A card alone is no preview.
	expect(observer.log).toEqual([]);
	await page.wait(540);
	page.leave(page.card("clock"));
	await page.wait(300);
	page.pointAt(page.name("store.ts", 2, "stamp"));
	await page.wait(400);
	page.key("j");
	expect(observer.log).toEqual([
		"cardHover clock",
		"end clock",
		"inlineHover clock",
		"end clock",
	]);
});

test("Code tells the open diff, and not one that is closed", async () => {
	const patch = "@@ -0,0 +1,2 @@\n+one\n+two";
	const base = { statOnly: false, patch, insertions: 2, deletions: 0 };
	const [file, hidden] = parseFileDiffs([
		{ ...base, path: "a.ts" },
		{ ...base, path: "bun.lock", statOnly: true, patch: null },
	]) as [ParsedFileDiff, ParsedFileDiff];
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	close.push(() => {
		act(() => root.unmount());
		container.remove();
	});
	const draw = (shown: ParsedFileDiff, threshold = 800) =>
		act(() =>
			root.render(
				<ObserverContext.Provider value={observer}>
					<DiffView
						key={`${shown.newPath} ${threshold}`}
						file={shown}
						mode="inline"
						largeFileLineThreshold={threshold}
						fileContents={null}
						fileContentsError={null}
						onModeChange={() => {}}
						onExpandDiff={async () => ({ ...file, newPath: "bun.lock" })}
					/>
				</ObserverContext.Provider>,
			),
		);
	const expand = () =>
		act(async () => {
			[...container.querySelectorAll("button")]
				.find(({ textContent }) => textContent === "Expand diff")
				?.click();
		});
	draw(file);
	expect(observer.drawn).toEqual(["a.ts"]);
	draw(file, 1);
	expect(observer.drawn).toEqual([]);
	await expand();
	expect(observer.drawn).toEqual(["a.ts"]);
	draw(hidden);
	expect(observer.drawn).toEqual([]);
	await expand();
	expect(observer.drawn).toEqual(["bun.lock"]);
});

const token = "analytics-token";
const FILES: FileDiff[] = ["a.ts", "b.ts"].map((path) => ({
	path,
	statOnly: false,
	patch: "@@ -0,0 +1,1 @@\n+one",
	insertions: 1,
	deletions: 0,
}));

test("the full page sends what the user did, and nothing while the feature is off", async () => {
	// The app boots when main.tsx loads, so it needs a process of its own.
	if (process.env.MOLE_ANALYTICS_CHILD !== "1") {
		const child = Bun.spawn(
			["bun", "test", import.meta.path, "-t", "the full page"],
			{
				env: { ...process.env, MOLE_ANALYTICS_CHILD: "1" },
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const [exitCode, stdout, stderr] = await Promise.all([
			child.exited,
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
		]);
		if (exitCode !== 0) throw new Error(`${stdout}\n${stderr}`);
		return;
	}
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
	document.hasFocus = () => true;
	Object.defineProperty(document, "visibilityState", { value: "visible" });
	const dir = await mkdtemp(join(tmpdir(), "analytics-page-"));
	const container = document.createElement("div");
	container.innerHTML = '<div id="root"></div>';
	document.body.append(container);
	window.history.replaceState(null, "", `/?t=${token}`);
	try {
		const worktreePath = join(dir, "worktree");
		await mkdir(worktreePath);
		const store = new ReviewStore({
			statePath: join(dir, "review.json"),
			chatPath: join(dir, "chat.ndjson"),
			chatsDir: join(dir, "chats"),
		});
		await store.write(
			ReviewStateSchema.parse({
				version: 1,
				mode: "code",
				mr: {
					host: "gitlab.example.com",
					projectPath: "acme/shop",
					iid: 42,
					webUrl: "https://gitlab.example.com/acme/shop/-/merge_requests/42",
					title: "Add a cart",
					sourceBranch: "cart",
					targetBranch: "main",
				},
				revision: {
					headSha: "head",
					mergeBaseSha: "base",
					diffRefs: { baseSha: "base", startSha: "base", headSha: "head" },
					syncedAt: "2027-01-01T00:00:00.000Z",
				},
				worktreePath,
				repoRoot: worktreePath,
				layerStatus: "ready",
				layerError: null,
				layers: [
					{ id: "l1", title: "All", tldr: "All", files: ["a.ts", "b.ts"] },
				],
			}),
		);
		const host = { approved: false, fails: false };
		const approvalState = () => ({
			approved: host.approved,
			currentUser: "sam",
			approvalsLeft: null,
			approvedBy: [],
			rules: [],
		});
		const flags = new FeatureFlagStore(join(dir, "features.json"));
		const routes = createReviewRoutes({
			token,
			store,
			diff: parseFileDiffs(FILES),
			promptSourceDir: join(dir, "prompts"),
			featureFlagStore: flags,
			persistConfig: async () => {},
			gitHost: {
				fetchApprovalState: async () => approvalState(),
				approveMr: async () => {
					if (host.fails) throw new Error("The host said no");
					host.approved = true;
					return approvalState();
				},
				unapproveMr: async () => {
					host.approved = false;
					return approvalState();
				},
			},
		});
		const sent: Observation[] = [];
		let requests = 0;
		globalThis.fetch = Object.assign(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const request = new Request(
					new URL(String(input), "http://127.0.0.1"),
					init,
				);
				if (new URL(request.url).pathname !== "/api/analytics")
					return routes(request);
				requests++;
				const { observations }: Observations = await request.json();
				sent.push(...observations);
				return new Response(null, { status: 204 });
			},
			{ preconnect: () => {} },
		);
		const wait = (ms: number) => act(() => Bun.sleep(ms));
		await act(async () => {
			await import("../main");
		});
		await wait(100);
		const press = (selector: string, text = "") =>
			act(() => {
				const found = [
					...container.querySelectorAll<HTMLElement>(selector),
				].find((each) =>
					(
						each.getAttribute("aria-label") ??
						each.textContent ??
						""
					).startsWith(text),
				);
				if (!found) throw new Error(`No ${selector} ${text}`);
				found.click();
			});
		const isTab = (name: string) =>
			[...container.querySelectorAll("[role=tab]")]
				.find((tab) => (tab.getAttribute("aria-label") ?? "").startsWith(name))
				?.getAttribute("aria-selected");

		press("button", "Code");
		await wait(1_200);
		const hasButton = (label: string) =>
			container.querySelector(`button[aria-label="${label}"]`) !== null;
		expect(hasButton("Review analytics")).toBe(false);
		press("button", "Approve");
		await wait(20);
		expect(hasButton("Close the question")).toBe(false);
		press("button", "Unapprove");
		await wait(20);
		expect(requests).toBe(0);
		press("button", "Overview");

		const { setFeatureFlag } = await import("../feature-flags");
		await act(() => setFeatureFlag(token, "analytics", true));
		await wait(20);
		expect(requests).toBe(1);
		expect(sent).toEqual([]);

		press("button", "Code");
		expect(isTab("Layers")).toBe("true");
		await wait(2_200);
		press("[role=tab]", "Files");
		expect([isTab("Layers"), isTab("Files")]).toEqual(["false", "true"]);
		press("button", "Tag whole file");
		press("button", "Tag whole file");
		press("button", "Collapse agent panel");
		press("button", "Open agent panel");
		press("button", "Overview");
		press("button", "Code");
		// The list of Code is still the same one.
		expect(isTab("Files")).toBe("true");
		container
			.querySelector('a[aria-label="Open in GitLab"]')
			?.addEventListener("click", (event) => event.preventDefault());
		press('a[aria-label="Open in GitLab"]');
		await wait(50);
		const times = sent.filter(({ event }) => event === "time_spent");
		expect(new Set(times.map(({ mode }) => mode))).toEqual(
			new Set(["overview", "layers", "files"]),
		);
		const others = sent.filter(({ event }) => event !== "time_spent");
		const names = others.map((each) =>
			"file" in each && each.file
				? `${each.event} ${each.mode} ${each.file}`
				: `${each.event} ${each.mode}`,
		);
		expect(names).toEqual([
			"mode_changed layers",
			"diff_viewed layers a.ts",
			"mode_changed files",
			"file_tagged files a.ts",
			"chat_toggled files",
			"chat_toggled files",
			"mode_changed overview",
			"mode_changed files",
			"pr_opened_in_remote files",
		]);

		expect(hasButton("Review analytics")).toBe(true);
		host.fails = true;
		press("button", "Approve");
		await wait(20);
		expect(hasButton("Close the question")).toBe(false);
		host.fails = false;
		press("button", "Approve");
		await wait(20);
		press("button", "4 of 5");
		await wait(20);
		expect(hasButton("Close the question")).toBe(false);
		// Another approval is another question. Without an approval there is none.
		press("button", "Unapprove");
		await wait(20);
		press("button", "Approve");
		await wait(20);
		expect(hasButton("Close the question")).toBe(true);
		press("button", "Unapprove");
		await wait(20);
		expect(hasButton("Close the question")).toBe(false);
		press("button", "Approve");
		await wait(20);
		press("button", "Close the question");
		await wait(20);
		expect(
			sent.flatMap((each) =>
				each.event === "review_rated" ? [each.understanding] : [],
			),
		).toEqual([4]);
	} finally {
		container.remove();
		await rm(dir, { recursive: true, force: true });
	}
}, 20_000);
