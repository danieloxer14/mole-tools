import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FeatureFlagStore } from "../../src/adapters/feature-flags/store";
import type { FlowsSnapshot } from "../../src/features/review/flows/schema";
import {
	createReviewRoutes,
	type ReviewRoutesOptions,
} from "../../src/features/review/routes";
import { ReviewStateSchema } from "../../src/features/review/state";
import { ReviewStore } from "../../src/features/review/store";
import type { ReviewAgent } from "../../src/ports/review-agent";
import type { FileDiff } from "../../src/ports/vcs";
import { parseFileDiff } from "../../src/shared/diff-parse";

/** A small invented review with flows, for tests of the routes and of the page. */

export const TOKEN = "test-token";
export const REVISION_KEY = "head:base";
/** What git says about a new file. */
const newFile = (path: string, lines: string[]): FileDiff => ({
	path,
	statOnly: false,
	patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join("\n")}`,
	insertions: lines.length,
	deletions: 0,
});
/** The diff of a new file. */
export const added = (path: string, lines: string[]) =>
	parseFileDiff(newFile(path, lines));
export const FILES = [
	newFile("api.ts", ["export const send = () => post();"]),
	newFile("app.ts", ["export const remove = () => send();"]),
	newFile("bun.lock", ["{}"]),
];
const DIFF = FILES.map(parseFileDiff);
const step = (title: string, path: string) => ({
	title,
	ranges: [{ path, side: "new", startLine: 1, endLine: 1 }],
});
const APP = { path: "app.ts", line: 1 };
/** What a good agent answers to each question. */
export const ANSWERS: Record<string, unknown> = {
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
			{ key: "s1", line: { ...APP, side: "new" }, title: "Remove an item" },
			{
				key: "s2",
				line: { path: "api.ts", side: "new", line: 1 },
				title: "Send it",
			},
		],
	},
};

/** The real routes, with an agent that writes `answers`. */
export async function setupFlows({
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
			// The folder of this review is not a repo, so there is no code to read.
			analyseCode: async () => ({ status: "none", reason: "failed" }),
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
	/** Starts a build, and gives its stream. */
	const start = async () => {
		const body = { revisionKey: REVISION_KEY };
		const response = await send("/api/flows/build", body);
		if (!response.ok) throw new Error(`No build: ${response.status}`);
		return send("/api/flows/observe", {});
	};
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
		state,
		cleanUp: () => rm(dir, { recursive: true, force: true }),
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
