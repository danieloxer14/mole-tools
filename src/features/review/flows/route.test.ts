import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeVcs } from "../../../../test/fakes/FakeVcs";
import { ClaudeAgentAdapter } from "../../../adapters/agent/claude";
import { FeatureFlagStore } from "../../../adapters/feature-flags/store";
import type { ReviewAgent } from "../../../ports/review-agent";
import { parseFileDiff } from "../../../shared/diff-parse";
import { createReviewRoutes, type ReviewRoutesOptions } from "../routes";
import { ReviewStateSchema } from "../state";
import { ReviewStore } from "../store";
import type { Build, FlowsSnapshot } from "./schema";

const TOKEN = "test-token";
const REVISION_KEY = "head:base";
const added = (path: string, lines: string[]) =>
	parseFileDiff({
		path,
		statOnly: false,
		patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join("\n")}`,
		insertions: lines.length,
		deletions: 0,
	});
const DIFF = [
	added("api.ts", ["export const send = () => post();"]),
	added("app.ts", ["export const remove = () => send();"]),
	added("bun.lock", ["{}"]),
];
const step = (title: string, path: string) => ({
	title,
	ranges: [{ path, side: "new", startLine: 1, endLine: 1 }],
});
const APP = { path: "app.ts", line: 1 };
const ANSWERS: Record<string, unknown> = {
	"steps-1": { steps: [step("Remove", "app.ts"), step("Send", "api.ts")] },
	plan: {
		flows: [{ name: "Remove", start: APP, places: [APP], result: "Gone" }],
		behaviours: [],
	},
	"flow-1": {
		stops: [
			{ step: "s1", note: "Starts", at: APP, next: APP },
			{ step: "s2", note: "Sends", at: { path: "api.ts", line: 1 } },
		],
	},
	"texts-1": {
		steps: [
			{ key: "s1", title: "Remove an item" },
			{ key: "s2", title: "Send it" },
		],
	},
};

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** The real routes, with an agent that writes `answers`. */
async function setup({
	answers = ANSWERS,
	isOn = true,
	agent,
	...options
}: Partial<ReviewRoutesOptions> & {
	answers?: Record<string, unknown>;
	isOn?: boolean;
	agent?: ReviewAgent;
} = {}) {
	const dir = await mkdtemp(join(tmpdir(), "flows-route-"));
	cleanups.push(() => rm(dir, { recursive: true, force: true }));
	const asked: string[] = [];
	/** Before the answer to a question. */
	const wait = new Map<string, Promise<void>>();
	const fake: ReviewAgent = {
		preflight: async () => {},
		async *run({ writeDir = "", signal }) {
			const name = writeDir.split("/").at(-1) ?? "";
			asked.push(name);
			await wait.get(name);
			if (signal?.aborted) return;
			const answer = answers[name];
			if (answer !== undefined)
				await Bun.write(join(writeDir, "output.json"), JSON.stringify(answer));
			yield { kind: "turn_end" };
		},
	};
	const state = ReviewStateSchema.parse({
		version: 1,
		mode: "code",
		mr: {
			host: "gitlab.example.com",
			projectPath: "group/project",
			iid: 42,
			webUrl: "https://gitlab.example.com/group/project/-/merge_requests/42",
			title: "Remove items",
			sourceBranch: "remove",
			targetBranch: "main",
		},
		revision: {
			headSha: "head",
			mergeBaseSha: "base",
			diffRefs: { baseSha: "base", startSha: "base", headSha: "head" },
			syncedAt: "2026-01-01T00:00:00Z",
		},
		worktreePath: dir,
		repoRoot: dir,
		layerStatus: "ready",
		layerError: null,
		layers: [],
		viewedFiles: ["api.ts"],
	});
	const store = new ReviewStore({
		statePath: join(dir, "review.json"),
		chatPath: join(dir, "chat.ndjson"),
		chatsDir: join(dir, "chats"),
	});
	await store.write(state);
	const featureFlagStore = new FeatureFlagStore(join(dir, "features.json"));
	if (isOn) await featureFlagStore.set("flows", true);
	const flowsDir = join(dir, "flows");
	const make = () => {
		const routes = createReviewRoutes({
			token: TOKEN,
			state,
			store,
			featureFlagStore,
			flowsDir,
			worktreePath: dir,
			promptSourceDir: join(dir, "prompts"),
			expandedDiff: DIFF,
			config: { diff: { ignore: ["*.lock"] } },
			createReviewAgent: () => agent ?? fake,
			...options,
		});
		return async (path: string, body?: unknown) =>
			routes(
				new Request(`http://127.0.0.1${path}`, {
					method: body === undefined ? "GET" : "POST",
					headers: { "X-Mole-Token": TOKEN },
					...(body === undefined ? {} : { body: JSON.stringify(body) }),
				}),
			);
	};
	const send = make();
	const get = async (): Promise<FlowsSnapshot> =>
		(await send("/api/flows")).json();
	const start = () => send("/api/flows/build", { revisionKey: REVISION_KEY });
	/** Waits until the snapshot has what the test needs. */
	const until = async (isReady: (snapshot: FlowsSnapshot) => boolean) => {
		for (;;) {
			const snapshot = await get();
			if (isReady(snapshot)) return snapshot;
			await Bun.sleep(2);
		}
	};
	const hold = (name: string) => {
		const { promise, resolve } = Promise.withResolvers<void>();
		wait.set(name, promise);
		return () => {
			wait.delete(name);
			resolve();
		};
	};
	return {
		dir,
		flowsDir,
		store,
		send,
		get,
		start,
		until,
		hold,
		asked,
		/** The same review in a new server. */
		restart: make,
	};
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
		size: { changedLines: 2, calls: 5 },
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
	const vcs = new FakeVcs();
	const { start, send, get, hold, asked } = await setup({
		vcs,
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
