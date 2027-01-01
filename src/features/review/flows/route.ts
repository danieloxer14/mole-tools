import { z } from "zod";
import { logger } from "../../../core/logger";
import type { ReviewAgent } from "../../../ports/review-agent";
import { ignoreMatcher } from "../../../shared/diff";
import type { ParsedFileDiff } from "../../../shared/diff-parse";
import { importanceRevisionKey } from "../../../shared/importance-revision-key";
import type { AgentSelection } from "../agent-selection";
import { type SseFrame, sseResponse } from "../sse";
import type { ReviewState } from "../state";
import { createCall } from "./build/call";
import { expectedCalls } from "./build/input";
import type { ReadBase } from "./build/texts";
import { type BuildEnd, type BuildPlan, FlowsJob } from "./job";
import { createQueue } from "./queue";
import type {
	Analysis,
	BuildFailure,
	FlowStep,
	FlowsContent,
	FlowsFile,
	FlowsSnapshot,
	FlowsViewedResponse,
} from "./schema";
import { changedLines, filePath } from "./step-lines";
import { FlowsStore, isSameRevision, type SavedFlows } from "./store";
import { keptMarks, viewedFilesAfter } from "./viewed";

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
	/** What git changed between two commits. Throws when one of them is gone. */
	diffBetween: (
		state: ReviewState,
		from: string,
		to: string,
	) => Promise<readonly ParsedFileDiff[]>;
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
	/** After a mark of the user is saved. A rebuild that keeps marks is not one. */
	onMarked: (marked: FlowsMarked) => void;
	onBuildEnd: (
		end: BuildEnd & { agent: AgentSelection; isFirst: boolean },
	) => void;
}

/** The flows of the page, saved or still in the making. */
export interface ShownFlows
	extends Pick<FlowsContent, "steps" | "flows" | "viewed"> {
	buildId: string;
	revision: FlowsFile["revision"];
	diff: readonly ParsedFileDiff[];
}

export interface FlowsMarked {
	flows: ShownFlows;
	/** The marks of the steps before this one. */
	before: FlowsContent["viewed"];
	/** The viewed files of the review. */
	files: { before: readonly string[]; after: readonly string[] };
}

export interface FlowsRoute {
	read: () => Promise<ShownFlows | null>;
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
	const job = new FlowsJob();
	const isIgnored = ignoreMatcher(options.ignore);

	async function snapshot(): Promise<FlowsSnapshot> {
		const [saved, { revision, viewedFiles }, { prompt }] = await Promise.all([
			store.read(),
			options.readState(),
			options.choosePrompt(),
		]);
		const outOfDate =
			saved !== null && !isSameRevision(saved.file.revision, revision);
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
			outOfDate,
			oldScores: outOfDate ? await store.oldScores(saved.file.revision) : null,
			promptChanged:
				saved !== null &&
				(saved.file.prompt.preset !== prompt.preset ||
					saved.file.prompt.version !== prompt.version),
			viewedFiles,
			wasRejected: store.wasRejected,
		};
	}

	/** The marks that the steps of a new build keep from the saved flows. */
	async function marksFor(
		state: ReviewState,
		{ file, diff }: SavedFlows,
		old: SavedFlows,
	): Promise<Pick<FlowsFile, "viewed" | "lostMarks">> {
		if (Object.keys(old.file.viewed).length === 0)
			return { viewed: {}, lostMarks: false };
		const from = old.file.revision;
		const to = file.revision;
		const changes = (a: string, b: string) =>
			a === b ? [] : options.diffBetween(state, a, b);
		try {
			const [head, base] = await Promise.all([
				changes(from.headSha, to.headSha),
				changes(from.mergeBaseSha, to.mergeBaseSha),
			]);
			return {
				viewed: keptMarks(old, file.steps, diff, { head, base }),
				lostMarks: false,
			};
		} catch (error) {
			logger.warn("review.flows.marks-lost", { reason: messageOf(error) });
			return { viewed: {}, lostMarks: true };
		}
	}

	/** Saves the flows of one build, with the marks of the flows before them. */
	function saver(state: ReviewState): BuildPlan["save"] {
		return (saved, newMarks, signal) =>
			inOrder(async () => {
				const old = await store.read();
				const kept = old
					? await marksFor(state, saved, old)
					: { viewed: {}, lostMarks: false };
				const file = {
					...saved.file,
					lostMarks: kept.lostMarks,
					viewed: { ...kept.viewed, ...newMarks() },
				};
				await store.save({ ...saved, file }, signal);
				// A complete build needs no Retry. The next one asks the agent again.
				if (Object.keys(file.notes.failedCalls).length === 0) answers.clear();
				// A sync takes the mark of a changed file away, also when all its steps keep theirs.
				const ids = Object.keys(kept.viewed);
				if (
					ids.length > 0 &&
					old &&
					!isSameRevision(old.file.revision, file.revision)
				)
					await changeFiles(file, saved.diff, ids);
			});
	}

	/** Gives the viewed files of the review after a change of these steps. */
	async function changeFiles(
		file: FlowsContent & Pick<FlowsFile, "revision">,
		diff: readonly ParsedFileDiff[],
		stepIds: readonly string[],
	): Promise<FlowsMarked["files"] & { after: string[] }> {
		let before: readonly string[] = [];
		const after = await options.changeViewedFiles(
			({ viewedFiles, revision }) => {
				before = viewedFiles;
				// Old flows say nothing about the files of a newer revision.
				return isSameRevision(file.revision, revision)
					? viewedFilesAfter(viewedFiles, file, diff, stepIds)
					: viewedFiles;
			},
		);
		return { before, after };
	}

	async function planBuild(state: ReviewState): Promise<BuildPlan> {
		const { prompt, selection, agent } = await options.choosePrompt();
		const { headSha, mergeBaseSha } = state.revision;
		const { title, description } = state.mr;
		const isFirst = !(await store.hasSaved());
		return {
			onEnd: (end) => options.onBuildEnd({ ...end, agent: selection, isFirst }),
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
			save: saver(state),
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
		let before: FlowsContent["viewed"] = {};
		const change = (old: FlowsContent["viewed"]) => {
			before = old;
			const next = { ...old };
			for (const id of stepIds)
				if (viewed) next[id] ??= now;
				else delete next[id];
			return next;
		};
		return inOrder(async () => {
			// A build that is saved can still run for a moment. Its file is newer.
			const marked =
				(await store.changeViewed(buildId, change)) ??
				job.changeViewed(buildId, change);
			if (!marked) return errorResponse("The flows changed", 409);
			const { file, diff } = marked;
			const files = await changeFiles(file, diff, stepIds);
			options.onMarked({ flows: { ...file, buildId, diff }, before, files });
			return Response.json({
				viewed: file.viewed,
				viewedFiles: files.after,
			} satisfies FlowsViewedResponse);
		});
	}

	/** The saved flows, or else what the running build has. The page has the same rule. */
	async function read(): Promise<ShownFlows | null> {
		const saved = await store.read();
		if (saved) return { ...saved.file, diff: saved.diff };
		const { build, diff, revision } = job;
		return build?.status === "running" && build.content && diff && revision
			? { ...build.content, buildId: build.buildId, revision, diff }
			: null;
	}

	return {
		read,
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

const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

/** Null when it is not JSON. The schema then refuses it. */
const bodyOf = (request: Request): Promise<unknown> =>
	request.json().catch(() => null);
