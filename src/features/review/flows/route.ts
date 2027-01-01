import { z } from "zod";
import type { ReviewAgent } from "../../../ports/review-agent";
import type { ParsedFileDiff } from "../../../shared/diff-parse";
import { importanceRevisionKey } from "../../../shared/importance-revision-key";
import type { AgentSelection } from "../agent-selection";
import { type SseFrame, sseResponse } from "../sse";
import type { ReviewState } from "../state";
import { createCall } from "./build/call";
import { expectedCalls } from "./build/input";
import type { ReadBase } from "./build/texts";
import { type BuildPlan, FlowsJob } from "./job";
import { createQueue } from "./queue";
import type {
	Analysis,
	BuildFailure,
	FlowStep,
	FlowsContent,
	FlowsSnapshot,
	FlowsViewedResponse,
} from "./schema";
import { changedLines, filePath } from "./step-lines";
import { FlowsStore } from "./store";
import { viewedFilesAfter } from "./viewed";

export interface FlowsRouteOptions {
	dir: string;
	isEnabled: () => Promise<boolean>;
	readState: () => Promise<ReviewState>;
	/** Changes the viewed files of the newest state. */
	changeViewedFiles: (
		change: (state: ReviewState) => string[],
	) => Promise<string[]>;
	/** Waits for a sync, which moves the revision, the diff and the worktree. */
	betweenSyncs: <T>(task: () => Promise<T>) => Promise<T>;
	/** The diff of the review at its revision, with every file. */
	finalDiff: () => readonly ParsedFileDiff[];
	/** Globs of files that the agent does not read. */
	ignore: readonly string[];
	readBase: (state: ReviewState, path: string) => ReturnType<ReadBase>;
	/** The active Flows prompt, and the agent that it asks for. */
	choosePrompt: () => Promise<{
		prompt: { text: string; preset: string; version: number };
		selection: AgentSelection;
		agent: ReviewAgent | undefined;
	}>;
	analyse: (input: {
		worktreePath: string;
		headSha: string;
		steps: readonly FlowStep[];
		signal: AbortSignal;
	}) => Promise<Analysis>;
	timeoutSeconds: number;
}

export interface FlowsRoute {
	/** Null when the path is not of Flows. */
	handle: (request: Request, url: URL) => Promise<Response | null>;
	stop: (failure?: BuildFailure) => void;
}

const BuildRequestSchema = z.object({ revisionKey: z.string() });
const ViewedRequestSchema = z.object({
	buildId: z.string(),
	stepIds: z.array(z.string()).min(1),
	viewed: z.boolean(),
});

const errorResponse = (error: string, status: number) =>
	Response.json({ error }, { status });

/** The HTTP surface of Flows. The caller has checked the token. */
export function createFlowsRoute(options: FlowsRouteOptions): FlowsRoute {
	const store = new FlowsStore(options.dir);
	/** Good answers of builds that did not get everything. */
	const answers = new Map<string, unknown>();
	/** A mark and its files change together, so the last mark decides about a file. */
	const inOrder = createQueue();
	const job = new FlowsJob(async (saved, signal) => {
		await store.save(saved, signal);
		// A complete build needs no Retry. The next one asks the agent again.
		if (Object.keys(saved.file.notes.failedCalls).length === 0) answers.clear();
	});
	const globs = options.ignore.map((glob) => new Bun.Glob(glob));
	const isIgnored = (path: string) => globs.some((glob) => glob.match(path));

	async function snapshot(): Promise<FlowsSnapshot> {
		const [saved, { revision }] = await Promise.all([
			store.read(),
			options.readState(),
		]);
		const shown = options
			.finalDiff()
			.filter((file) => !isIgnored(filePath(file)));
		return {
			file: saved?.file ?? null,
			diff: saved?.diff ?? (job.diff && [...job.diff]),
			build: job.build,
			size: {
				changedLines: changedLines(shown).size,
				calls: expectedCalls(shown),
			},
			outOfDate:
				saved !== null &&
				importanceRevisionKey(saved.file.revision) !==
					importanceRevisionKey(revision),
			wasRejected: store.wasRejected,
		};
	}

	async function planBuild(state: ReviewState): Promise<BuildPlan> {
		const { prompt, selection, agent } = await options.choosePrompt();
		const { headSha, mergeBaseSha } = state.revision;
		const { title, description } = state.mr;
		return {
			about: {
				revision: { headSha, mergeBaseSha },
				prompt: { preset: prompt.preset, version: prompt.version },
				agent: selection,
			},
			input: {
				pullRequest: { title, description, headSha, mergeBaseSha },
				diff: options.finalDiff(),
				isIgnored,
				readBase: (path) => options.readBase(state, path),
			},
			prepare: async (buildId, signal) => {
				if (!agent) throw new Error("There is no agent");
				await agent.preflight();
				signal.throwIfAborted();
				const { worktreePath } = state;
				return {
					call: createCall({
						agent,
						selection,
						worktreePath,
						runDir: await store.startRun(buildId),
						promptText: prompt.text,
						timeoutSeconds: options.timeoutSeconds,
						signal,
						answers,
					}),
					analyse: (steps) =>
						options.analyse({ worktreePath, headSha, steps, signal }),
				};
			},
		};
	}

	async function build(request: Request): Promise<Response> {
		const body = BuildRequestSchema.safeParse(await bodyOf(request));
		if (!body.success) return errorResponse("Invalid build request", 400);
		return options.betweenSyncs(async () => {
			const state = await options.readState();
			if (body.data.revisionKey !== importanceRevisionKey(state.revision))
				return errorResponse("The review is on another revision", 409);
			if (!job.isRunning) job.start(await planBuild(state));
			return new Response(null, { status: 204 });
		});
	}

	function watch(): Response {
		const states = job.watch();
		async function* frames(): AsyncIterable<SseFrame> {
			for await (const state of states) yield { event: "build", data: state };
			// The page tells an end from a lost connection by this frame.
			yield { event: "done", data: {} };
		}
		return sseResponse(frames());
	}

	async function changeViewed(request: Request): Promise<Response> {
		const body = ViewedRequestSchema.safeParse(await bodyOf(request));
		if (!body.success) return errorResponse("Invalid viewed request", 400);
		const { buildId, stepIds, viewed } = body.data;
		const now = new Date().toISOString();
		const change = (old: FlowsContent["viewed"]) => {
			const next = { ...old };
			for (const id of stepIds)
				if (viewed) next[id] ??= now;
				else delete next[id];
			return next;
		};
		return inOrder(async () => {
			const marked =
				job.changeViewed(buildId, change) ??
				(await store.changeViewed(buildId, change));
			if (!marked) return errorResponse("The flows changed", 409);
			const { file, diff } = marked;
			return Response.json({
				viewed: file.viewed,
				viewedFiles: await options.changeViewedFiles(
					({ viewedFiles, revision }) =>
						// Old flows say nothing about the files of a newer revision.
						importanceRevisionKey(file.revision) ===
						importanceRevisionKey(revision)
							? viewedFilesAfter(viewedFiles, file, diff, stepIds)
							: viewedFiles,
				),
			} satisfies FlowsViewedResponse);
		});
	}

	return {
		stop: (failure) => job.stop(failure),
		async handle(request, { pathname }) {
			if (pathname !== "/api/flows" && !pathname.startsWith("/api/flows/"))
				return null;
			if (!(await options.isEnabled()))
				return errorResponse("Feature disabled", 404);
			switch (`${request.method} ${pathname}`) {
				case "GET /api/flows":
					return Response.json(await snapshot());
				case "POST /api/flows/build":
					return build(request);
				case "POST /api/flows/observe":
					return watch();
				case "POST /api/flows/stop":
					job.stop();
					return new Response(null, { status: 204 });
				case "POST /api/flows/viewed":
					return changeViewed(request);
				default:
					return errorResponse("Not found", 404);
			}
		},
	};
}

/** Null when it is not JSON. The schema then refuses it. */
const bodyOf = (request: Request): Promise<unknown> =>
	request.json().catch(() => null);
