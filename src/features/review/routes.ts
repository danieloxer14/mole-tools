import { readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import {
	type CodexModelCatalogProcessRunner,
	type CodexModelChoice,
	discoverCodexModels,
} from "../../adapters/agent/codex-models";
import {
	type AgentEffort,
	AgentEffortSchema,
	CODEX_EFFORTS_BY_MODEL,
	isAgentEffort,
} from "../../adapters/agent/effort";
import { discoverClaudeModels } from "../../adapters/agent/model-catalog-claude";
import {
	discoverOmpModels,
	type OmpModelCatalogConfig,
	type OmpModelCatalogProcessRunner,
} from "../../adapters/agent/model-catalog-omp";
import {
	type AgentPanelLayout,
	AgentPanelLayoutSchema,
	ColorThemeSchema,
	type Config,
	ReviewConfigSchema,
} from "../../adapters/config/schema";
import type { FeatureFlagStore } from "../../adapters/feature-flags/store";
import {
	DEFAULT_PROMPTS,
	PROMPT_NAMES,
	PresetNameSchema,
	type PromptName,
	PromptNameSchema,
} from "../../adapters/prompts/defaults";
import {
	formatAgentNames,
	PROMPT_AGENT_NAMES,
	type PromptAgentName,
	type PromptVersionMeta,
} from "../../adapters/prompts/frontmatter";
import {
	listPresets,
	listVersions,
	loadPrompt,
	promptsDir,
	readPrompt,
	savePrompt,
} from "../../adapters/prompts/loader";
import { type SkillStore, SkillStoreError } from "../../adapters/skills/store";
import { PortError } from "../../core/errors";
import { logger } from "../../core/logger";
import type {
	CreateDiscussionInput,
	GitHost,
	HostDiscussion,
	MrApprovalState,
} from "../../ports/git-host";
import type { IssueTracker } from "../../ports/issue-tracker";
import type { AgentEvent, ReviewAgent } from "../../ports/review-agent";
import type { FileDiff, Vcs } from "../../ports/vcs";
import { APP_VERSION } from "../../shared/app-version";
import { filterDiff, ignoreMatcher } from "../../shared/diff";
import { type ParsedFileDiff, parseFileDiffs } from "../../shared/diff-parse";
import { selectDiffLines } from "../../shared/diff-selection";
import {
	defaultFeatureFlagValues,
	FeatureFlagIdSchema,
	type FeatureFlagValues,
	featureFlagViews,
} from "../../shared/feature-flags";
import { importanceRevisionKey } from "../../shared/importance-revision-key";
import { encodeProjectPath, type MrRef } from "../../shared/mr-url";
import {
	expandSkillTokens,
	findSkillTokenCandidates,
	SKILL_NAME_PATTERN,
	type SkillRef,
	type SkillToken,
} from "../../shared/skills";
import { agentAttemptTimeoutSeconds } from "./agent-attempt";
import {
	type AgentSelection,
	effectiveAgentSelection,
} from "./agent-selection";
import { handleDashboard } from "./analytics/dashboard/route";
import type { Recorder } from "./analytics/recorder";
import {
	type EndMessage,
	prIdOf,
	ReviewAnalytics,
} from "./analytics/review-analytics";
import { runChatTurn, validateChatTags } from "./chat";
import { type ChatTag, isOnePagerChatTag } from "./chat-tags";
import {
	appendGeneratedBody,
	buildCommentConversationMarkdown,
	COMMENT_FROM_CHAT_TIMEOUT_MS,
	runCommentFromChat,
} from "./comment-from-chat";
import { buildExplainMessage, explainChatTitle } from "./explain";
import { analyseCode } from "./flows/code/process";
import { createFlowsRoute, type FlowsRouteOptions } from "./flows/route";
import {
	generateImportance,
	ImportanceContestRequestSchema,
	type ImportanceContestResponse,
	ImportanceReasonSchema,
	type ImportanceResult,
	type ImportanceSnapshot,
	importanceFilePath,
	readImportanceResult,
	writeImportanceResult,
} from "./importance";
import {
	appendImportanceLedgerEntry,
	buildImportanceContestReport,
	findImportanceRunEntry,
	IMPORTANCE_LEDGER_FILE,
	type ImportanceLedgerRunEntry,
} from "./importance-ledger";
import {
	generateLayers,
	type LayerGenerationResult,
	type LayerMergeRequest,
	type ReviewLayerConfig,
	reviewLayerPromptName,
} from "./layers";
import {
	generateOnePager,
	type OnePagerGenerationResult,
	type OnePagerLocation,
	type OnePagerSnapshot,
	onePagerLocation,
	readOnePagerDocument,
} from "./one-pager";
import type { ReviewPaths } from "./paths";
import {
	compareReviewHead,
	type ReviewMergeRequest,
	syncReview,
	syncReviewMetadata,
} from "./setup";
import { type SseFrame, sseResponse } from "./sse";
import {
	CHAT_ID_PATTERN,
	ChatKindSchema,
	type ChatMeta,
	createChatMeta,
	type Draft,
	type DraftSelection,
	DraftSelectionSchema,
	deriveChatTitle,
	isMarkdownSelection,
	type MarkdownSelection,
	type ReviewState,
	ReviewStateSchema,
} from "./state";
import type { ReviewStore } from "./store";
import type { VersionStatus } from "./version-check";

const DEFAULT_LARGE_FILE_LINE_THRESHOLD = 800;

export type ReviewFileSide = "new" | "old";

export interface ReviewFileRequest {
	path: string;
	side: ReviewFileSide;
	revision: string;
}

export interface ReviewRoutesOptions {
	token: string;
	state?: ReviewState;
	store?: ReviewStore;
	skillStore?: SkillStore;
	featureFlagStore?: FeatureFlagStore;
	importanceDir?: string;
	onePagerDir?: string;
	flowsDir?: string;
	/** Aborts when the server stops. Then no agent of a flows build may stay. */
	shutdown?: AbortSignal;
	analyseCode?: FlowsRouteOptions["analyse"];
	readOnePagerDocument?: typeof readOnePagerDocument;
	paths?: Pick<
		ReviewPaths,
		"layersDir" | "promptDir" | "layerPath" | "promptPath"
	>;
	discussions?: HostDiscussion[];
	diff?: ParsedFileDiff[];
	layerDiff?: FileDiff[];
	expandedDiff?: ParsedFileDiff[];
	getDiscussions?: () => Promise<HostDiscussion[]>;
	ref?: MrRef;
	fetchMr?: (ref: MrRef) => Promise<ReviewMergeRequest>;
	gitHost?: Partial<
		Pick<
			GitHost,
			| "fetchMr"
			| "createDiscussion"
			| "listDiscussions"
			| "fetchApprovalState"
			| "approveMr"
			| "unapproveMr"
			| "getGitLabAuthToken"
		>
	>;
	gitLabMediaFetch?: typeof fetch;
	getFileContents?: (request: ReviewFileRequest) => Promise<string | null>;
	worktreePath?: string;
	largeFileLineThreshold?: number;
	reviewAgent?: ReviewAgent;
	layerAgent?: ReviewAgent;
	vcs?: Vcs;
	issues?: IssueTracker | null;
	config?:
		| (Pick<Config, "jira"> &
				Partial<
					Pick<
						Config,
						| "review"
						| "prompts"
						| "diff"
						| "appearance"
						| "agentPanel"
						| "updates"
					>
				>)
		| {
				diff?: { ignore?: string[] };
				jira?: { enabled?: boolean; branchPattern?: string };
				updates?: Config["updates"];
				review?: ReviewLayerConfig & {
					largeFileLineThreshold?: number;
					agent?: PromptAgentName;
					binary?: string;
					model?: string;
					effort?: AgentEffort;
				};
		  };
	mr?: LayerMergeRequest;
	promptSourceDir?: string;
	commentFromChatTimeoutMs?: number;
	promptText?: string;
	explainPromptText?: string;
	persistConfig?: (partial: Partial<Config>) => Promise<void>;
	ompModelCatalogProcessRunner?: OmpModelCatalogProcessRunner;
	claudeModelCatalogFetcher?: typeof fetch;
	createReviewAgent?: (override?: {
		agent?: PromptAgentName;
		binary?: string | null;
		model?: string;
		effort?: AgentEffort | null;
	}) => ReviewAgent;
	versionStatus?: Promise<VersionStatus>;
	/** Saves the events of the review analytics. Without it, nothing is recorded. */
	analytics?: Recorder;
	/** The old head, when the start of this run moved the review. */
	syncedFrom?: string;
	codexModelCatalogProcessRunner?: CodexModelCatalogProcessRunner;
}

export interface ReviewApiState extends ReviewState {
	diff: ParsedFileDiff[];
	discussions: HostDiscussion[];
	approval: MrApprovalState | null;
	largeFileLineThreshold: number;
	/** Chats with a turn running on the server right now. */
	busyChatIds: string[];
}
interface DisplayDiffVariants {
	display: ParsedFileDiff[];
	full: ParsedFileDiff[];
}

/** State changed by the lightweight progress endpoint. */
export type ReviewProgressResponse = Pick<
	ReviewApiState,
	"layers" | "viewedFiles" | "collapsedDiscussionIds"
>;

export type ReviewRouteHandler = (request: Request) => Promise<Response>;

function jsonResponse(value: unknown, status = 200): Response {
	return new Response(JSON.stringify(value), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
		},
	});
}

function emptyResponse(status: number): Response {
	return new Response(null, { status });
}

function hasToken(request: Request, token: string): boolean {
	const url = new URL(request.url);
	return (
		url.searchParams.get("t") === token ||
		request.headers.get("x-mole-token") === token
	);
}

interface DescriptionUpload {
	secret: string;
	filename: string;
}

function parseDescriptionUpload(pathname: string): DescriptionUpload | null {
	const prefix = "/api/description-media/";
	if (!pathname.startsWith(prefix)) return null;
	const segments = pathname.slice(prefix.length).split("/");
	if (segments.length !== 2) return null;
	const [secret, encodedFilename] = segments;
	if (!secret || !/^[a-f0-9]{32}$/i.test(secret) || !encodedFilename) {
		return null;
	}

	let filename: string;
	try {
		filename = decodeURIComponent(encodedFilename);
	} catch {
		return null;
	}
	if (
		filename === "" ||
		filename === "." ||
		filename === ".." ||
		Array.from(filename).some(
			(character) =>
				character === "/" ||
				character === "\\" ||
				character <= "\u001f" ||
				character === "\u007f",
		)
	) {
		return null;
	}
	return { secret, filename };
}

interface GitLabProjectApi {
	origin: string;
	hostname: string;
	pathPrefix: string;
}

function validatedGitLabProjectApi(
	mr: ReviewState["mr"],
): GitLabProjectApi | null {
	if (
		mr.host.trim() !== mr.host ||
		mr.webUrl.trim() !== mr.webUrl ||
		mr.projectPath.trim() !== mr.projectPath ||
		mr.projectPath.startsWith("/") ||
		mr.projectPath.endsWith("/")
	) {
		return null;
	}
	const projectSegments = mr.projectPath.split("/");
	if (
		projectSegments.some(
			(segment) =>
				segment === "" ||
				segment === "." ||
				segment === ".." ||
				Array.from(segment).some(
					(character) =>
						character === "/" ||
						character === "\\" ||
						character === "?" ||
						character === "#" ||
						character <= "\u001f" ||
						character === "\u007f",
				),
		)
	) {
		return null;
	}

	let webUrl: URL;
	try {
		webUrl = new URL(mr.webUrl);
	} catch {
		return null;
	}
	if (
		(webUrl.protocol !== "http:" && webUrl.protocol !== "https:") ||
		webUrl.username !== "" ||
		webUrl.password !== "" ||
		webUrl.host.toLowerCase() !== mr.host.toLowerCase()
	) {
		return null;
	}

	const mrRoute = `/${projectSegments.map(encodeURIComponent).join("/")}/-/merge_requests/${mr.iid}`;
	const pathname = webUrl.pathname.endsWith("/")
		? webUrl.pathname.slice(0, -1)
		: webUrl.pathname;
	if (!pathname.endsWith(mrRoute)) return null;
	const pathPrefix = pathname.slice(0, pathname.length - mrRoute.length);
	if (
		(pathPrefix !== "" &&
			(!pathPrefix.startsWith("/") ||
				pathPrefix.startsWith("//") ||
				pathPrefix.endsWith("/"))) ||
		pathPrefix
			.split("/")
			.slice(1)
			.some((segment) => {
				if (segment === "") return true;
				try {
					const decoded = decodeURIComponent(segment);
					return (
						decoded === "." ||
						decoded === ".." ||
						Array.from(decoded).some(
							(character) =>
								character === "/" ||
								character === "\\" ||
								character <= "\u001f" ||
								character === "\u007f",
						)
					);
				} catch {
					return true;
				}
			})
	) {
		return null;
	}

	return {
		origin: webUrl.origin,
		hostname: webUrl.host,
		pathPrefix,
	};
}

async function parseBody(
	request: Request,
): Promise<Record<string, unknown> | null> {
	try {
		const value: unknown = await request.json();
		return typeof value === "object" && value !== null && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

function isPathInside(root: string, candidate: string): boolean {
	const rel = relative(root, candidate);
	return (
		rel !== "" &&
		rel !== ".." &&
		!rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) &&
		!isAbsolute(rel)
	);
}

function validateReviewPath(root: string, requestedPath: string): string {
	if (
		!requestedPath ||
		requestedPath.includes("\0") ||
		isAbsolute(requestedPath)
	) {
		throw new Error("Invalid file path");
	}
	const candidate = resolve(root, requestedPath);
	if (!isPathInside(root, candidate))
		throw new Error("File path escapes worktree");
	return candidate;
}

async function ensureReviewPathInside(
	root: string,
	candidate: string,
): Promise<void> {
	try {
		const resolved = await realpath(candidate);
		if (!isPathInside(root, resolved))
			throw new Error("File path escapes worktree");
		return;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}

	let parent = dirname(candidate);
	while (true) {
		try {
			const resolved = await realpath(parent);
			if (resolved !== root && !isPathInside(root, resolved))
				throw new Error("File path escapes worktree");
			return;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			const next = dirname(parent);
			if (next === parent) throw error;
			parent = next;
		}
	}
}

/** Resolve a browser-supplied path without allowing traversal outside worktree. */
export async function resolveReviewFilePath(
	worktreePath: string,
	requestedPath: string,
): Promise<string> {
	const root = await realpath(worktreePath);
	const candidate = validateReviewPath(root, requestedPath);
	const resolved = await realpath(candidate);
	if (!isPathInside(root, resolved))
		throw new Error("File path escapes worktree");
	return resolved;
}

function countLines(file: ParsedFileDiff): number {
	return file.hunks.reduce((total, hunk) => total + hunk.lines.length, 0);
}

export function isLargeDiff(file: ParsedFileDiff, threshold: number): boolean {
	return countLines(file) > threshold;
}

interface ChatRequestPayload {
	chatId: string;
	message: string;
	tags: ChatTag[];
	openFile: string | null;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function promptErrorResponse(error: unknown): Response {
	if (error instanceof PortError || error instanceof z.ZodError) {
		return jsonResponse({ error: errorMessage(error) }, 400);
	}
	return jsonResponse({ error: errorMessage(error) }, 500);
}

function skillErrorResponse(error: unknown): Response {
	if (error instanceof SkillStoreError) {
		const status =
			error.code === "invalid" ? 400 : error.code === "conflict" ? 409 : 404;
		return jsonResponse({ error: error.message }, status);
	}
	return jsonResponse({ error: errorMessage(error) }, 500);
}

function sameRevision(
	left: ReviewState["revision"],
	right: ReviewState["revision"],
): boolean {
	return (
		left.headSha === right.headSha &&
		left.mergeBaseSha === right.mergeBaseSha &&
		left.diffRefs.baseSha === right.diffRefs.baseSha &&
		left.diffRefs.startSha === right.diffRefs.startSha &&
		left.diffRefs.headSha === right.diffRefs.headSha
	);
}
function validateChatRequest(
	body: Record<string, unknown> | null,
): ChatRequestPayload | string {
	if (!body) return "Expected a JSON object";

	if (typeof body.chatId !== "string" || !CHAT_ID_PATTERN.test(body.chatId)) {
		return "Chat id is invalid";
	}

	if (typeof body.message !== "string" || body.message.trim().length === 0) {
		return "Chat message must not be empty";
	}

	let tags: ChatTag[];
	try {
		tags = validateChatTags(body.tags === undefined ? [] : body.tags);
	} catch (error) {
		return errorMessage(error);
	}

	let openFile: string | null = null;
	if (body.openFile !== undefined && body.openFile !== null) {
		if (typeof body.openFile !== "string")
			return "Current file must be a string";
		if (body.openFile.includes("\0")) return "Current file contains a NUL byte";
		if (body.openFile.length > 0) openFile = body.openFile;
	}

	return { chatId: body.chatId, message: body.message, tags, openFile };
}

interface ExplainRequestPayload {
	discussionId: string;
}

function validateExplainRequest(
	body: Record<string, unknown> | null,
): ExplainRequestPayload | string {
	if (!body) return "Expected a JSON object";
	if (
		typeof body.discussionId !== "string" ||
		body.discussionId.trim().length === 0
	) {
		return "Discussion id is invalid";
	}
	return { discussionId: body.discussionId };
}

function chatEventFrame(event: AgentEvent): SseFrame | null {
	switch (event.kind) {
		case "text":
			return { event: "text", data: { text: event.delta } };
		case "tool":
			return {
				event: "tool",
				data: { name: event.name, phase: event.phase },
			};
		case "error":
			return { event: "error", data: { message: event.message } };
		case "diagnostic":
		case "session":
		case "turn_end":
			return null;
	}
	return null;
}

function chatErrorStream(message: string): Response {
	async function* frames(): AsyncIterable<SseFrame> {
		yield { event: "error", data: { message } };
	}
	return sseResponse(frames());
}

function sseResponseWithStatus(
	source: AsyncIterable<SseFrame>,
	status: number,
): Response {
	const response = sseResponse(source);
	if (response.status === status) return response;
	return new Response(response.body, {
		status,
		headers: response.headers,
	});
}

function commentSseResponse(
	status: number,
	frames: readonly SseFrame[],
): Response {
	async function* source(): AsyncIterable<SseFrame> {
		for (const frame of frames) yield frame;
	}
	return sseResponseWithStatus(source(), status);
}

function commentSseError(message: string, status: number): Response {
	return commentSseResponse(status, [
		{ event: "error", data: { message } },
		{ event: "done", data: { status: "failed", error: message } },
	]);
}

interface CommentDraftRequestPayload {
	selection: DraftSelection;
	filePath: string;
}

function validateCommentDraftRequest(
	body: Record<string, unknown> | null,
): CommentDraftRequestPayload | string {
	if (!body) return "Expected a JSON object";
	const selection = DraftSelectionSchema.safeParse(body.selection);
	if (!selection.success)
		return `Invalid comment selection: ${selection.error.message}`;
	if (selection.data.endLine < selection.data.startLine)
		return "Comment selection range is reversed";
	if (typeof body.filePath !== "string" || body.filePath.length === 0)
		return "Comment file path must not be empty";
	if (body.filePath.includes("\0"))
		return "Comment file path contains a NUL byte";
	if (body.filePath !== selection.data.path)
		return "Comment file path must match selection path";
	return {
		selection: selection.data,
		filePath: body.filePath,
	};
}

interface SseFrameQueue {
	push(frame: SseFrame): void;
	close(): void;
	frames(): AsyncIterable<SseFrame>;
}

function createSseFrameQueue(): SseFrameQueue {
	const pending: SseFrame[] = [];
	let closed = false;
	let wake: (() => void) | null = null;

	function push(frame: SseFrame): void {
		if (closed) return;
		pending.push(frame);
		wake?.();
		wake = null;
	}

	function close(): void {
		closed = true;
		wake?.();
		wake = null;
	}

	async function* frames(): AsyncIterable<SseFrame> {
		while (true) {
			const frame = pending.shift();
			if (frame) {
				yield frame;
				continue;
			}
			if (closed) return;
			await new Promise<void>((resolve) => {
				wake = resolve;
			});
		}
	}

	return { push, close, frames };
}

export function createReviewRoutes(
	options: ReviewRoutesOptions,
): ReviewRouteHandler {
	let fallbackState = options.state
		? ReviewStateSchema.parse(options.state)
		: null;
	let currentDiff = options.diff ?? [];
	let hiddenSnapshot: {
		key: string;
		promise: Promise<DisplayDiffVariants>;
	} | null = null;
	let displayMutationQueue = Promise.resolve();
	function serializeDisplayMutation<T>(
		operation: () => Promise<T>,
	): Promise<T> {
		const run = displayMutationQueue.then(operation, operation);
		displayMutationQueue = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}
	let currentLayerDiff = options.layerDiff;
	let currentExpandedDiff = options.expandedDiff;
	let currentMr = options.mr;
	let initialLayerRunAllowed = true;
	const versionStatus: Promise<VersionStatus> =
		options.versionStatus ??
		Promise.resolve({
			current: APP_VERSION,
			latest: null,
			updateAvailable: false,
			releases: [],
		});
	let shownVersion = options.config?.updates?.lastShownVersion;
	let acknowledgementInFlight: {
		version: string;
		promise: Promise<void>;
	} | null = null;
	let codexModelChoicesPromise: Promise<CodexModelChoice[]> | null = null;
	let fallbackDiscussions = [...(options.discussions ?? [])];
	const threshold =
		options.largeFileLineThreshold ??
		options.config?.review?.largeFileLineThreshold ??
		DEFAULT_LARGE_FILE_LINE_THRESHOLD;

	const settings = {
		prompts: {
			...((
				options.config as
					| { prompts?: Partial<Record<PromptName, string>> }
					| undefined
			)?.prompts ?? {}),
		} as Partial<Record<PromptName, string>>,
		review: {
			agent:
				(options.config as { review?: { agent?: PromptAgentName } } | undefined)
					?.review?.agent ?? "claude",
			model: (options.config as { review?: { model?: string } } | undefined)
				?.review?.model,
			effort:
				(options.config as { review?: { effort?: AgentEffort } } | undefined)
					?.review?.effort ?? null,
		},
		appearance: {
			colorTheme:
				(options.config as Config | undefined)?.appearance?.colorTheme ??
				"default",
		},
		agentPanel: AgentPanelLayoutSchema.parse(
			(options.config as Config | undefined)?.agentPanel ?? {},
		),
	};
	let persistedReviewConfig: Config["review"] = ReviewConfigSchema.parse(
		options.config?.review ?? {},
	);
	const layerAgent = options.layerAgent ?? options.reviewAgent;
	async function featureFlags(): Promise<FeatureFlagValues> {
		return options.featureFlagStore
			? options.featureFlagStore.read()
			: defaultFeatureFlagValues();
	}
	const chatAgent = options.reviewAgent;
	function defaultSelection(): AgentSelection {
		return {
			agent: settings.review.agent,
			model: settings.review.model ?? null,
			effort: settings.review.effort,
		};
	}
	const modelEffortCatalogs = new Map<
		PromptAgentName,
		Promise<Map<string, readonly string[]>>
	>();
	function ompModelCatalogConfig(): OmpModelCatalogConfig {
		if (settings.review.agent !== "omp") return {};
		return {
			review: {
				agent: "omp",
				binary: persistedReviewConfig.binary,
			},
		};
	}
	function modelEffortsFor(
		agent: PromptAgentName,
	): Promise<Map<string, readonly string[]>> {
		let catalog = modelEffortCatalogs.get(agent);
		if (!catalog) {
			catalog =
				agent === "omp"
					? discoverOmpModels(
							ompModelCatalogConfig(),
							options.ompModelCatalogProcessRunner,
						).then(
							(models) =>
								new Map(
									models.map(({ id, efforts }) => [id, efforts] as const),
								),
						)
					: agent === "codex"
						? Promise.resolve(
								new Map(
									Object.entries(CODEX_EFFORTS_BY_MODEL).map(
										([id, efforts]) => [id, efforts] as const,
									),
								),
							)
						: discoverClaudeModels({
								apiKey: process.env.ANTHROPIC_API_KEY ?? null,
								fetcher: options.claudeModelCatalogFetcher,
							}).then(
								({ models }) =>
									new Map(
										models.map(({ id, efforts }) => [id, efforts] as const),
									),
							);
			modelEffortCatalogs.set(agent, catalog);
		}
		return catalog.catch(() => {
			if (modelEffortCatalogs.get(agent) === catalog) {
				modelEffortCatalogs.delete(agent);
			}
			return new Map<string, readonly string[]>();
		});
	}
	async function effectivePromptSelection(
		version: PromptVersionMeta,
	): Promise<AgentSelection> {
		const fallback = defaultSelection();
		const selection = effectiveAgentSelection(version, fallback);
		if (selection.effort === null || selection.model === null) return selection;
		if (
			selection.agent === "claude" &&
			(version.agent !== null ||
				version.effort !== null ||
				version.model === null)
		) {
			return selection;
		}

		const modelEfforts = await modelEffortsFor(selection.agent);
		if (modelEfforts.get(selection.model)?.includes(selection.effort)) {
			return selection;
		}
		if (version.agent === null && version.effort == null) {
			return { ...selection, effort: null };
		}
		throw new PortError(
			`Effort ${selection.effort} is not supported by model ${selection.model}`,
		);
	}
	async function slotSelection(slot: PromptName): Promise<AgentSelection> {
		const version = await readPrompt(slot, {
			preset: presetFor(slot),
			dir: promptDirOption(),
		});
		return effectivePromptSelection(version);
	}
	function agentForSelection(
		selection: AgentSelection,
	): ReviewAgent | undefined {
		const originalReview = options.config?.review;
		const originalAgent = originalReview?.agent ?? "claude";
		const originalBinary = originalReview?.binary;
		const binary =
			!originalBinary || selection.agent !== originalAgent
				? undefined
				: selection.agent === settings.review.agent
					? persistedReviewConfig.binary === originalBinary
						? undefined
						: (persistedReviewConfig.binary ?? null)
					: null;
		return options.createReviewAgent?.({
			agent: selection.agent,
			...(binary === undefined ? {} : { binary }),
			model: selection.model ?? undefined,
			...(selection.effort === null ? {} : { effort: selection.effort }),
		});
	}
	async function agentForSlot(
		slot: PromptName,
		fallback: ReviewAgent | undefined,
	): Promise<{
		agent: ReviewAgent | undefined;
		selection: AgentSelection | null;
	}> {
		if (!options.createReviewAgent) return { agent: fallback, selection: null };
		const selection = await slotSelection(slot);
		return { agent: agentForSelection(selection), selection };
	}
	function presetFor(slot: PromptName): string {
		return settings.prompts[slot] ?? "default";
	}

	function promptDirOption(): string {
		return options.promptSourceDir ?? promptsDir();
	}

	function parseSlot(value: string): PromptName | null {
		const parsed = PromptNameSchema.safeParse(value);
		return parsed.success ? parsed.data : null;
	}

	async function latestVersion(
		slot: PromptName,
		preset: string,
	): Promise<number> {
		const versions = await listVersions(slot, preset, promptDirOption());
		return versions.at(-1) ?? 1;
	}
	function codexModelChoices(): Promise<CodexModelChoice[]> {
		if (!codexModelChoicesPromise) {
			const binary =
				settings.review.agent === "codex"
					? (persistedReviewConfig.binary ?? "codex")
					: "codex";
			codexModelChoicesPromise = discoverCodexModels(
				binary,
				options.worktreePath ?? process.cwd(),
				options.codexModelCatalogProcessRunner,
			).catch(() => []);
		}
		return codexModelChoicesPromise;
	}

	async function codexModelsSnapshot(): Promise<Response> {
		return jsonResponse({ models: await codexModelChoices() });
	}

	async function settingsSnapshot(): Promise<Response> {
		try {
			const slots = await Promise.all(
				PROMPT_NAMES.map(async (slot) => {
					const activePreset = settings.prompts[slot] ?? "default";
					const presets = await listPresets(slot, promptDirOption());
					return {
						slot,
						activePreset,
						presets: await Promise.all(
							presets.map(async (name) => ({
								name,
								latest: await latestVersion(slot, name),
							})),
						),
					};
				}),
			);
			return jsonResponse({
				slots,
				review: {
					agent: settings.review.agent,
					model: settings.review.model,
					effort: settings.review.effort ?? undefined,
					agents: [...PROMPT_AGENT_NAMES],
				},
			});
		} catch (error) {
			return promptErrorResponse(error);
		}
	}

	async function updateReviewSettings(request: Request): Promise<Response> {
		const parsed = z
			.object({
				agent: z.enum(PROMPT_AGENT_NAMES),
				model: z.string().nullable().optional(),
				effort: AgentEffortSchema.nullable().optional(),
			})
			.superRefine((selection, context) => {
				const model = selection.model?.trim() || undefined;
				if (
					selection.effort != null &&
					!isAgentEffort(selection.agent, selection.effort, model)
				) {
					context.addIssue({
						code: "custom",
						path: ["effort"],
						message: `Unsupported effort for ${selection.agent}`,
					});
				}
			})
			.safeParse(await parseBody(request));
		if (!parsed.success)
			return jsonResponse({ error: parsed.error.message }, 400);

		if (!options.createReviewAgent)
			return jsonResponse(
				{ error: "Review agent selection is unavailable" },
				501,
			);
		const model = parsed.data.model?.trim() || undefined;
		const agentChanged = parsed.data.agent !== settings.review.agent;
		const agentOrModelChanged = agentChanged || model !== settings.review.model;
		if (agentOrModelChanged) {
			const incompatiblePrompts: Array<{
				slot: PromptName;
				effort: AgentEffort;
			}> = [];
			for (const slot of PROMPT_NAMES) {
				if (!slot.startsWith("review-")) continue;
				const prompt = await readPrompt(slot, {
					preset: presetFor(slot),
					dir: promptDirOption(),
				});
				if (
					prompt.agent === null &&
					prompt.effort !== null &&
					!isAgentEffort(
						parsed.data.agent,
						prompt.effort,
						prompt.model ?? model,
					)
				) {
					incompatiblePrompts.push({ slot, effort: prompt.effort });
				}
			}
			if (incompatiblePrompts.length > 0) {
				const details = incompatiblePrompts
					.map(({ slot, effort }) => `${slot} (${effort})`)
					.join(", ");
				return jsonResponse(
					{
						error: `Cannot change the default agent or model: active default-agent prompt effort is unsupported for ${details}. Change or clear those prompt efforts, or assign those prompts an explicit agent.`,
					},
					400,
				);
			}
		}
		const effort = parsed.data.effort ?? null;
		const {
			model: _existingModel,
			effort: _existingEffort,
			...existingReview
		} = persistedReviewConfig;
		const { binary: _existingBinary, ...reviewWithoutBinary } = existingReview;
		const review = {
			...(agentChanged ? reviewWithoutBinary : existingReview),
			agent: parsed.data.agent,
			...(model === undefined ? {} : { model }),
			...(effort === null ? {} : { effort }),
		};
		await options.persistConfig?.({ review });
		persistedReviewConfig = review;
		modelEffortCatalogs.clear();
		codexModelChoicesPromise = null;

		settings.review = { agent: parsed.data.agent, model, effort };
		return jsonResponse({
			agent: parsed.data.agent,
			model,
			effort: effort ?? undefined,
		});
	}

	async function updateAppearanceSettings(request: Request): Promise<Response> {
		const parsed = z
			.object({ colorTheme: ColorThemeSchema })
			.safeParse(await parseBody(request));
		if (!parsed.success)
			return jsonResponse({ error: parsed.error.message }, 400);
		const previous = settings.appearance;
		settings.appearance = { colorTheme: parsed.data.colorTheme };
		try {
			await options.persistConfig?.({
				appearance: { colorTheme: parsed.data.colorTheme },
			});
		} catch (error) {
			settings.appearance = previous;
			throw error;
		}
		return jsonResponse({ colorTheme: parsed.data.colorTheme });
	}

	async function updateAgentPanelLayout(request: Request): Promise<Response> {
		const parsed = AgentPanelLayoutSchema.required().safeParse(
			await parseBody(request),
		);
		if (!parsed.success)
			return jsonResponse({ error: parsed.error.message }, 400);
		const agentPanel: AgentPanelLayout = parsed.data;
		await options.persistConfig?.({ agentPanel });
		settings.agentPanel = agentPanel;
		return jsonResponse(agentPanel);
	}

	async function promptRead(url: URL, slot: PromptName): Promise<Response> {
		try {
			const preset =
				url.searchParams.get("preset") ?? settings.prompts[slot] ?? "default";
			PresetNameSchema.parse(preset);

			const rawRevision = url.searchParams.get("rev");
			let version: number | undefined;
			if (rawRevision !== null) {
				if (!/^[1-9]\d*$/.test(rawRevision)) {
					throw new PortError("Invalid prompt revision");
				}
				version = Number(rawRevision);
				if (!Number.isSafeInteger(version)) {
					throw new PortError("Invalid prompt revision");
				}
			}

			const prompt = await readPrompt(slot, {
				preset,
				version,
				dir: promptDirOption(),
			});
			const versions = await listVersions(slot, preset, promptDirOption());
			return jsonResponse({
				text: prompt.text,
				preset: prompt.preset,
				version: prompt.version,
				agent: prompt.agent,
				model: prompt.model,
				effort: prompt.effort,
				versions,
			});
		} catch (error) {
			return promptErrorResponse(error);
		}
	}

	async function promptSave(
		request: Request,
		slot: PromptName,
	): Promise<Response> {
		try {
			const body = await parseBody(request);
			if (!body) throw new PortError("Expected a JSON object");
			if (typeof body.text !== "string")
				throw new PortError("Prompt text must be a string");

			const rawAgent = body.agent;
			if (
				rawAgent !== undefined &&
				rawAgent !== null &&
				(typeof rawAgent !== "string" ||
					!PROMPT_AGENT_NAMES.includes(rawAgent as PromptAgentName))
			) {
				return jsonResponse(
					{
						error: `Prompt agent must be ${formatAgentNames([
							...PROMPT_AGENT_NAMES,
							"null",
						])}`,
					},
					400,
				);
			}
			const agent =
				rawAgent === null || rawAgent === undefined
					? null
					: (rawAgent as PromptAgentName);
			const rawModel = body.model;
			if (
				rawModel !== undefined &&
				rawModel !== null &&
				typeof rawModel !== "string"
			) {
				throw new PortError("Prompt model must be a string or null");
			}
			const model =
				typeof rawModel === "string" ? rawModel.trim() || null : null;
			const rawEffort = body.effort;
			if (
				rawEffort !== undefined &&
				rawEffort !== null &&
				typeof rawEffort !== "string"
			) {
				throw new PortError("Prompt effort must be a string or null");
			}
			const effort =
				typeof rawEffort === "string" && rawEffort.length > 0
					? AgentEffortSchema.parse(rawEffort)
					: null;
			const selectedAgent = agent ?? settings.review.agent;
			const selectedModel =
				agent === null ? (model ?? settings.review.model) : model;
			if (
				effort !== null &&
				!isAgentEffort(selectedAgent, effort, selectedModel)
			) {
				throw new PortError(
					`Prompt effort is not supported by ${selectedAgent}`,
				);
			}
			if (
				effort !== null &&
				selectedModel !== null &&
				selectedModel !== undefined &&
				selectedAgent !== "claude"
			) {
				const supportedEfforts = await modelEffortsFor(selectedAgent);
				if (!supportedEfforts.get(selectedModel)?.includes(effort)) {
					throw new PortError(
						`Prompt effort ${effort} is not supported by model ${selectedModel}`,
					);
				}
			}
			const presetValue =
				body.preset === undefined ? presetFor(slot) : body.preset;
			if (typeof presetValue !== "string" || presetValue.length === 0)
				throw new PortError("Prompt preset must be a non-empty string");
			const preset = PresetNameSchema.parse(presetValue);
			const latest = await readPrompt(slot, {
				preset,
				dir: promptDirOption(),
			});
			if (
				body.text.trim() === latest.text.trim() &&
				agent === latest.agent &&
				model === latest.model &&
				effort === latest.effort
			)
				return jsonResponse({ version: latest.version, saved: false });

			const version = await savePrompt(slot, {
				preset,
				text: body.text,
				agent,
				model,
				effort,
				dir: promptDirOption(),
			});
			return jsonResponse({ version, saved: true });
		} catch (error) {
			return promptErrorResponse(error);
		}
	}

	async function promptCreatePreset(
		request: Request,
		slot: PromptName,
	): Promise<Response> {
		try {
			const body = await parseBody(request);
			if (!body) throw new PortError("Expected a JSON object");

			const parsedName = PresetNameSchema.safeParse(body.name);
			if (!parsedName.success)
				return jsonResponse({ error: errorMessage(parsedName.error) }, 400);

			const name = parsedName.data;
			const dir = promptDirOption();
			const presets = await listPresets(slot, dir);
			if (presets.includes(name)) return jsonResponse({ presets }, 409);

			const source = body.from ?? settings.prompts[slot] ?? "default";
			if (typeof source !== "string")
				throw new PortError("Prompt preset must be a string");
			const prompt = await readPrompt(slot, { preset: source, dir });
			await savePrompt(slot, {
				preset: name,
				text: prompt.text,
				agent: prompt.agent,
				model: prompt.model,
				effort: prompt.effort,
				dir,
			});
			return jsonResponse({ presets: await listPresets(slot, dir) });
		} catch (error) {
			return promptErrorResponse(error);
		}
	}

	async function promptSetActive(
		request: Request,
		slot: PromptName,
	): Promise<Response> {
		try {
			const body = await parseBody(request);
			const preset = body?.preset;
			const notFound = `Prompt preset '${String(preset)}' not found for ${slot}`;
			if (typeof preset !== "string" || preset.length === 0)
				return jsonResponse({ error: notFound }, 400);
			if (!PresetNameSchema.safeParse(preset).success)
				return jsonResponse({ error: notFound }, 400);

			const dir = promptDirOption();
			if (!(await listPresets(slot, dir)).includes(preset))
				return jsonResponse({ error: notFound }, 400);

			settings.prompts[slot] = preset;
			await options.persistConfig?.({ prompts: { ...settings.prompts } });
			return jsonResponse({ activePreset: preset });
		} catch (error) {
			return promptErrorResponse(error);
		}
	}

	async function promptRollback(
		request: Request,
		slot: PromptName,
	): Promise<Response> {
		try {
			const body = await parseBody(request);
			if (!body) throw new PortError("Expected a JSON object");
			if (typeof body.preset !== "string" || body.preset.length === 0)
				throw new PortError("Prompt preset must be a non-empty string");
			const preset = PresetNameSchema.parse(body.preset);
			const rev = body.rev;
			if (typeof rev !== "number" || !Number.isSafeInteger(rev) || rev <= 0) {
				throw new PortError("Invalid prompt revision");
			}

			const prompt = await readPrompt(slot, {
				preset,
				version: rev,
				dir: promptDirOption(),
			});
			const version = await savePrompt(slot, {
				preset,
				text: prompt.text,
				agent: prompt.agent,
				model: prompt.model,
				effort: prompt.effort,
				dir: promptDirOption(),
			});
			return jsonResponse({ version });
		} catch (error) {
			return promptErrorResponse(error);
		}
	}

	async function promptReset(
		request: Request,
		slot: PromptName,
	): Promise<Response> {
		try {
			const body = await parseBody(request);
			if (!body) throw new PortError("Expected a JSON object");
			if (typeof body.preset !== "string" || body.preset.length === 0)
				throw new PortError("Prompt preset must be a non-empty string");
			const preset = PresetNameSchema.parse(body.preset);
			await readPrompt(slot, { preset, dir: promptDirOption() });
			const version = await savePrompt(slot, {
				preset,
				text: DEFAULT_PROMPTS[slot],
				agent: null,
				model: null,
				effort: null,
				dir: promptDirOption(),
			});
			return jsonResponse({ version });
		} catch (error) {
			return promptErrorResponse(error);
		}
	}

	async function skillList(store: SkillStore): Promise<Response> {
		try {
			return jsonResponse({ skills: await store.list() });
		} catch (error) {
			return skillErrorResponse(error);
		}
	}

	async function skillCreate(
		request: Request,
		store: SkillStore,
	): Promise<Response> {
		const body = await parseBody(request);
		if (!body) return jsonResponse({ error: "Expected a JSON object" }, 400);
		if (typeof body.name !== "string")
			return jsonResponse({ error: "Name is required" }, 400);

		try {
			return jsonResponse({ skill: await store.create(body.name) }, 201);
		} catch (error) {
			return skillErrorResponse(error);
		}
	}

	async function skillRead(
		url: URL,
		name: string,
		store: SkillStore,
	): Promise<Response> {
		const rawVersion = url.searchParams.get("version");
		if (rawVersion !== null && !/^[1-9]\d*$/.test(rawVersion)) {
			return jsonResponse({ error: "Invalid skill version" }, 400);
		}
		const version = rawVersion === null ? undefined : Number(rawVersion);
		try {
			return jsonResponse(await store.read(name, version));
		} catch (error) {
			return skillErrorResponse(error);
		}
	}

	async function skillSave(
		request: Request,
		name: string,
		store: SkillStore,
	): Promise<Response> {
		const body = await parseBody(request);
		if (!body) return jsonResponse({ error: "Expected a JSON object" }, 400);
		if (typeof body.text !== "string")
			return jsonResponse({ error: "Skill text must be a string" }, 400);

		try {
			return jsonResponse({ version: await store.saveActive(name, body.text) });
		} catch (error) {
			return skillErrorResponse(error);
		}
	}

	async function skillCreateVersion(
		request: Request,
		name: string,
		store: SkillStore,
	): Promise<Response> {
		const body = await parseBody(request);
		if (!body) return jsonResponse({ error: "Expected a JSON object" }, 400);
		if (typeof body.text !== "string")
			return jsonResponse({ error: "Skill text must be a string" }, 400);

		try {
			return jsonResponse({
				version: await store.createVersion(name, body.text),
			});
		} catch (error) {
			return skillErrorResponse(error);
		}
	}

	async function skillActivate(
		request: Request,
		name: string,
		store: SkillStore,
	): Promise<Response> {
		const body = await parseBody(request);
		if (!body) return jsonResponse({ error: "Expected a JSON object" }, 400);
		if (
			typeof body.version !== "number" ||
			!Number.isSafeInteger(body.version) ||
			body.version <= 0
		) {
			return jsonResponse({ error: "Invalid skill version" }, 400);
		}

		try {
			return jsonResponse({
				activeVersion: await store.activate(name, body.version),
			});
		} catch (error) {
			return skillErrorResponse(error);
		}
	}

	async function skillDelete(
		name: string,
		store: SkillStore,
	): Promise<Response> {
		try {
			await store.delete(name);
			return jsonResponse({ deleted: true });
		} catch (error) {
			return skillErrorResponse(error);
		}
	}
	function hiddenRevisionKey(state: ReviewState): string {
		return `${state.revision.mergeBaseSha}\u0000${state.revision.headSha}`;
	}

	async function hiddenDiffVariants(
		state: ReviewState,
	): Promise<DisplayDiffVariants> {
		const key = hiddenRevisionKey(state);
		if (hiddenSnapshot?.key === key) return hiddenSnapshot.promise;
		if (!options.vcs) throw new Error("Whitespace diff is unavailable");

		const load = options.vcs
			.diffRange(
				state.repoRoot,
				state.revision.mergeBaseSha,
				state.revision.headSha,
				{ ignoreWhitespace: true },
			)
			.then((fullDiff) => ({
				display: parseFileDiffs(
					filterDiff(fullDiff, options.config?.diff?.ignore ?? []),
				),
				full: parseFileDiffs(fullDiff),
			}));
		const tracked = load.catch((error) => {
			if (hiddenSnapshot?.promise === tracked) hiddenSnapshot = null;
			throw error;
		});
		hiddenSnapshot = { key, promise: tracked };
		return tracked;
	}

	async function diffVariants(
		state: ReviewState,
	): Promise<DisplayDiffVariants> {
		if (state.showWhitespaceChanges) {
			return {
				display: currentDiff,
				full: currentExpandedDiff ?? currentDiff,
			};
		}
		return hiddenDiffVariants(state);
	}

	let layerRun: Promise<LayerGenerationResult> | null = null;

	function recoverOrphanedLayerRun(state: ReviewState): ReviewState {
		if (state.layerStatus !== "running" || layerRun) return state;
		return { ...state, layerStatus: "pending", layerError: null };
	}

	async function currentState(): Promise<ReviewState> {
		const state = await options.store?.read();
		if (state) {
			const recovered = recoverOrphanedLayerRun(state);
			if (recovered === state || !options.store) {
				fallbackState = recovered;
				return fallbackState;
			}
			fallbackState = await options.store.mutate((current) =>
				recoverOrphanedLayerRun(current ?? state),
			);
			return fallbackState;
		}
		if (!fallbackState) throw new Error("Review state is unavailable");
		fallbackState = recoverOrphanedLayerRun(fallbackState);
		return fallbackState;
	}
	function importanceDirFor(state: ReviewState): string {
		return (
			options.importanceDir ??
			join(dirname(state.worktreePath), "review-importance")
		);
	}

	function importanceResultPathFor(state: ReviewState): string {
		return join(importanceDirFor(state), "importance.json");
	}

	function importanceLedgerPathFor(state: ReviewState): string {
		return join(importanceDirFor(state), IMPORTANCE_LEDGER_FILE);
	}

	let importanceRun: {
		key: string;
		controller: AbortController;
		promise: Promise<ImportanceSnapshot>;
	} | null = null;
	let importanceStartGate: Promise<unknown> = Promise.resolve();
	let importanceWriteGate: Promise<unknown> = Promise.resolve();

	function serializeImportanceWrite<T>(run: () => Promise<T>): Promise<T> {
		const next = importanceWriteGate.then(run, run);
		importanceWriteGate = next.catch(() => undefined);
		return next;
	}

	async function importanceSnapshot(
		state?: ReviewState,
	): Promise<ImportanceSnapshot> {
		const snapshotState = state ?? (await currentState());
		const revisionKey = importanceRevisionKey(snapshotState.revision);
		if (importanceRun?.key === revisionKey) {
			return { revisionKey, status: "running", error: null, files: [] };
		}

		const result = await readImportanceResult(
			importanceResultPathFor(snapshotState),
		);
		if (result && importanceRevisionKey(result.revision) === revisionKey) {
			if (result.status === "ready")
				analytics.scoresReady(snapshotState, result.files, false);
			return {
				revisionKey,
				status: result.status,
				error: result.error,
				files: result.files,
			};
		}
		return { revisionKey, status: "pending", error: null, files: [] };
	}

	async function contestImportance(request: Request): Promise<Response> {
		const parsed = ImportanceContestRequestSchema.safeParse(
			await parseBody(request),
		);
		if (!parsed.success) {
			return jsonResponse({ error: parsed.error.message }, 400);
		}
		const { revisionKey, path, fileIndex, spanIndex, expected, score, reason } =
			parsed.data;
		const reasonTrimmed = reason.trim();
		const parsedReason = ImportanceReasonSchema.safeParse(reasonTrimmed);
		if (!parsedReason.success) {
			return jsonResponse({ error: parsedReason.error.message }, 400);
		}
		if (score === expected.score && reasonTrimmed === expected.reason) {
			return jsonResponse(
				{ error: "Contest must change the score or reason" },
				400,
			);
		}

		return serializeImportanceWrite(async () => {
			const { state, parsedDiff } = await serializeDisplayMutation(
				async () => ({ state: await currentState(), parsedDiff: currentDiff }),
			);
			const key = importanceRevisionKey(state.revision);
			if (key !== revisionKey || importanceRun?.key === key) {
				return jsonResponse(
					{ error: "Importance results changed. Reload the review." },
					409,
				);
			}

			const result = await readImportanceResult(importanceResultPathFor(state));
			if (
				result?.status !== "ready" ||
				importanceRevisionKey(result.revision) !== key
			) {
				return jsonResponse(
					{ error: "Importance results changed. Reload the review." },
					409,
				);
			}

			const file = result.files[fileIndex];
			const before = file?.spans[spanIndex];
			if (
				!file ||
				file.path !== path ||
				!before ||
				before.side !== expected.side ||
				before.startLine !== expected.startLine ||
				before.endLine !== expected.endLine ||
				before.score !== expected.score ||
				before.reason !== expected.reason
			) {
				return jsonResponse(
					{ error: "Importance results changed. Reload the review." },
					409,
				);
			}

			const after = { ...before, score, reason: reasonTrimmed };
			let run: ImportanceLedgerRunEntry | null = null;
			if (result.runId) {
				const candidate = await findImportanceRunEntry(
					importanceLedgerPathFor(state),
					result.runId,
				).catch(() => null);
				if (candidate && importanceRevisionKey(candidate.revision) === key) {
					run = candidate;
				}
			}
			const parsedFile = parsedDiff.find(
				(candidate) => importanceFilePath(candidate) === path,
			);
			const report = buildImportanceContestReport({
				appVersion: APP_VERSION,
				revision: state.revision,
				path,
				before,
				after,
				run,
				runId: result.runId ?? null,
				fileIndex,
				spanIndex,
				file: parsedFile,
			});
			const files = result.files.map((resultFile, resultFileIndex) =>
				resultFileIndex === fileIndex
					? {
							...resultFile,
							spans: resultFile.spans.map((span, resultSpanIndex) =>
								resultSpanIndex === spanIndex ? after : span,
							),
						}
					: resultFile,
			);
			try {
				await writeImportanceResult(importanceResultPathFor(state), {
					...result,
					files,
				});
			} catch (error) {
				return jsonResponse(
					{ error: `Unable to save importance: ${errorMessage(error)}` },
					500,
				);
			}
			analytics.scoresReady(state, files);

			try {
				await appendImportanceLedgerEntry(importanceLedgerPathFor(state), {
					version: 1,
					kind: "contest",
					contestId: crypto.randomUUID(),
					recordedAt: new Date().toISOString(),
					runId: result.runId ?? null,
					revision: {
						headSha: state.revision.headSha,
						mergeBaseSha: state.revision.mergeBaseSha,
					},
					path,
					fileIndex,
					spanIndex,
					before,
					after,
					report,
				});
			} catch (error) {
				logger.warn("review.importance.ledger-failed", {
					error: errorMessage(error),
				});
			}

			const response: ImportanceContestResponse = {
				snapshot: { revisionKey: key, status: "ready", error: null, files },
				report,
			};
			return jsonResponse(response);
		});
	}

	async function runImportance(
		state: ReviewState,
		key: string,
		parsedDiff: ParsedFileDiff[],
		controller: AbortController,
	): Promise<ImportanceSnapshot> {
		const startedAt = Date.now();
		const isFirst = !(await Bun.file(importanceResultPathFor(state)).exists());
		const runId = crypto.randomUUID();
		const prompt = {
			slot: "review-importance" as const,
			preset: presetFor("review-importance"),
			version: null as number | null,
		};
		let agentMeta: {
			agent: string;
			model: string | null;
			effort: string | null;
		} | null = null;
		let result: Omit<ImportanceSnapshot, "revisionKey"> = {
			status: "failed",
			error: null,
			files: [],
		};
		let attempts = 0;
		let systemPrompt: string | null = null;
		let input: string | null = null;
		let messages: string[] = [];
		try {
			const promptVersion = await readPrompt("review-importance", {
				preset: prompt.preset,
				dir: promptDirOption(),
			});
			prompt.version = promptVersion.version;
			const summaryPrompt = await readPrompt("review-file-summary", {
				preset: presetFor("review-file-summary"),
				dir: promptDirOption(),
			});
			let agent: ReviewAgent | undefined;
			if (options.createReviewAgent) {
				const selection = await effectivePromptSelection(promptVersion);
				agentMeta = {
					agent: selection.agent,
					model: selection.model,
					effort: selection.effort,
				};
				agent = agentForSelection(selection);
			} else {
				agent = layerAgent;
			}
			if (!agent) {
				result = {
					status: "failed",
					error: "Importance agent is unavailable",
					files: [],
				};
			} else {
				const generated = await generateImportance({
					agent,
					state,
					parsedDiff,
					dir: importanceDirFor(state),
					promptText: promptVersion.text,
					summaryPromptText: summaryPrompt.text,
					runId,
					config: options.config,
					signal: controller.signal,
				});
				result = {
					status: generated.status,
					error: generated.error,
					files: generated.files,
				};
				attempts = generated.attempts;
				systemPrompt = generated.systemPrompt;
				input = generated.input;
				messages = generated.messages;
			}
		} catch (error) {
			result = {
				status: "failed",
				error: errorMessage(error),
				files: [],
			};
		}

		if (controller.signal.aborted) {
			return { revisionKey: key, status: "pending", error: null, files: [] };
		}
		try {
			return await serializeImportanceWrite(async () => {
				if (controller.signal.aborted) {
					return {
						revisionKey: key,
						status: "pending",
						error: null,
						files: [],
					};
				}
				const latest = await currentState();
				const latestKey = importanceRevisionKey(latest.revision);
				if (latestKey !== key) {
					return {
						revisionKey: latestKey,
						status: "pending",
						error: null,
						files: [],
					};
				}

				const persisted: ImportanceResult = {
					version: 1,
					revision: {
						headSha: state.revision.headSha,
						mergeBaseSha: state.revision.mergeBaseSha,
					},
					status: result.status === "ready" ? "ready" : "failed",
					error: result.error,
					files: result.files,
					generatedAt: new Date().toISOString(),
					runId,
				};
				try {
					await writeImportanceResult(
						importanceResultPathFor(state),
						persisted,
					);
				} catch (error) {
					return {
						revisionKey: key,
						status: "failed",
						error: `Unable to save importance: ${errorMessage(error)}`,
						files: [],
					};
				}
				if (persisted.status === "ready")
					analytics.scoresReady(state, persisted.files);
				analytics.importanceGenerated(state, {
					startedAt,
					status: persisted.status,
					agent: agentMeta,
					isFirst,
				});
				await appendImportanceLedgerEntry(importanceLedgerPathFor(state), {
					version: 1,
					kind: "run",
					runId,
					recordedAt: new Date().toISOString(),
					revision: persisted.revision,
					status: persisted.status,
					error: persisted.error,
					attempts,
					prompt,
					agent: agentMeta,
					systemPrompt,
					input,
					messages,
					files: persisted.files,
				}).catch((error) =>
					logger.warn("review.importance.ledger-failed", {
						error: errorMessage(error),
					}),
				);
				return { revisionKey: key, ...result };
			});
		} catch (error) {
			return {
				revisionKey: key,
				status: "failed",
				error: errorMessage(error),
				files: [],
			};
		}
	}

	function startImportance(
		force: boolean,
		expectedRevisionKey?: string,
	): Promise<ImportanceSnapshot> {
		const decision = importanceStartGate.then(async () => {
			const { state, parsedDiff } = await serializeDisplayMutation(
				async () => ({ state: await currentState(), parsedDiff: currentDiff }),
			);
			const key = importanceRevisionKey(state.revision);
			if (force && expectedRevisionKey !== key) {
				return { promise: Promise.resolve(await importanceSnapshot()) };
			}
			if (importanceRun?.key === key) {
				return { promise: importanceRun.promise };
			}
			importanceRun?.controller.abort();
			const snapshot = await importanceSnapshot(state);
			if (
				snapshot.status === "ready" ||
				(!force && snapshot.status === "failed")
			) {
				return { promise: Promise.resolve(snapshot) };
			}

			const controller = new AbortController();
			const promise = runImportance(state, key, parsedDiff, controller);
			const tracked = { key, controller, promise };
			importanceRun = tracked;
			void promise.finally(() => {
				if (importanceRun === tracked) importanceRun = null;
			});
			return { promise };
		});
		importanceStartGate = decision.then(
			() => undefined,
			() => undefined,
		);
		return decision.then(({ promise }) => promise);
	}

	async function importanceStream(
		force: boolean,
		expectedRevisionKey?: string,
	): Promise<Response> {
		async function* frames(): AsyncIterable<SseFrame> {
			const state = await currentState();
			const revisionKey = importanceRevisionKey(state.revision);
			if (!options.createReviewAgent && !layerAgent) {
				yield {
					event: "status",
					data: { status: "unavailable", revisionKey },
				};
				yield {
					event: "error",
					data: { message: "Importance agent is unavailable", revisionKey },
				};
				yield { event: "done", data: { status: "failed", revisionKey } };
				return;
			}

			yield { event: "status", data: { status: "running", revisionKey } };
			try {
				const result = await startImportance(force, expectedRevisionKey);
				yield { event: "status", data: result };
				if (result.status === "failed") {
					yield {
						event: "error",
						data: {
							message: result.error ?? "Importance generation failed",
							revisionKey: result.revisionKey,
						},
					};
				}
				yield {
					event: "done",
					data: { status: result.status, revisionKey: result.revisionKey },
				};
			} catch (error) {
				yield {
					event: "error",
					data: { message: errorMessage(error), revisionKey },
				};
				yield { event: "done", data: { status: "failed", revisionKey } };
			}
		}
		return sseResponse(frames());
	}

	function onePagerDirFor(state: ReviewState): string {
		return (
			options.onePagerDir ??
			join(dirname(state.worktreePath), "review-one-pager")
		);
	}

	let onePagerRun: {
		promise: Promise<OnePagerGenerationResult>;
	} | null = null;
	const activeOnePagerTurns = new Set<string>();
	const readOnePager = options.readOnePagerDocument ?? readOnePagerDocument;

	async function onePagerSnapshot(): Promise<OnePagerSnapshot> {
		const state = await currentState();
		const { documentPath } = onePagerLocation(onePagerDirFor(state));
		const document = await readOnePager(documentPath);
		return {
			status: onePagerRun ? "running" : document ? "ready" : "idle",
			markdown: document?.markdown ?? null,
			updatedAt: document?.updatedAt ?? null,
		};
	}

	function startOnePager(): Promise<OnePagerGenerationResult> {
		if (onePagerRun) return onePagerRun.promise;
		if (activeOnePagerTurns.size > 0) {
			return Promise.resolve({
				status: "failed",
				error: "Wait for the one pager chat to finish before regenerating",
			} satisfies OnePagerGenerationResult);
		}

		const promise = Promise.resolve().then(async () => {
			const startedAt = Date.now();
			const { agent, selection } = await agentForSlot(
				"review-one-pager",
				layerAgent,
			);
			if (!agent) {
				return {
					status: "failed",
					error: "One pager agent is unavailable",
				} satisfies OnePagerGenerationResult;
			}

			const state = await currentState();
			const dir = onePagerDirFor(state);
			const isFirst = !(await Bun.file(
				onePagerLocation(dir).documentPath,
			).exists());
			const result = await generateOnePager({
				agent,
				state,
				parsedDiff: currentDiff,
				dir,
				promptSourceDir: options.promptSourceDir,
				promptPreset: presetFor("review-one-pager"),
				config: options.config,
			});
			analytics.onePagerGenerated(
				state,
				{ startedAt, status: result.status, agent: selection, isFirst },
				false,
			);
			return result;
		});
		const tracked = { promise };
		onePagerRun = tracked;
		void promise.then(
			() => {
				if (onePagerRun === tracked) onePagerRun = null;
			},
			() => {
				if (onePagerRun === tracked) onePagerRun = null;
			},
		);
		return promise;
	}

	async function onePagerStream(start: boolean): Promise<Response> {
		async function* frames(): AsyncIterable<SseFrame> {
			try {
				const run = start ? startOnePager() : onePagerRun?.promise;
				if (!run) {
					const snapshot = await onePagerSnapshot();
					yield { event: "status", data: snapshot };
					yield {
						event: "done",
						data: { status: snapshot.status },
					};
					return;
				}

				yield { event: "status", data: { status: "running" } };
				const result = await run;
				yield { event: "status", data: await onePagerSnapshot() };
				if (result.status === "failed") {
					yield { event: "error", data: { message: result.error } };
				}
				yield { event: "done", data: { status: result.status } };
			} catch (error) {
				yield {
					event: "error",
					data: { message: errorMessage(error) },
				};
				yield { event: "done", data: { status: "failed" } };
			}
		}

		return sseResponse(frames());
	}

	const flows = createFlowsRoute({
		dir:
			options.flowsDir ??
			join(dirname(options.worktreePath ?? process.cwd()), "review-flows"),
		isEnabled: async () => (await featureFlags()).flows,
		readState: currentState,
		changeViewedFiles: async (change) => {
			const next = await mutateState((state) => ({
				...state,
				viewedFiles: change(state),
			}));
			return next.viewedFiles;
		},
		betweenSyncs: serializeDisplayMutation,
		finalDiff: () => currentExpandedDiff ?? currentDiff,
		ignore: options.config?.diff?.ignore ?? [],
		readBase: async (state, path) =>
			(await options.vcs?.readFileAtRevision?.(
				state.repoRoot,
				state.revision.mergeBaseSha,
				path,
			)) ?? null,
		diffBetween: async (state, from, to) => {
			if (!options.vcs) throw new Error("There is no git");
			return parseFileDiffs(
				await options.vcs.diffRange(state.repoRoot, from, to),
			);
		},
		choosePrompt: async () => {
			const prompt = await readPrompt("review-flows", {
				preset: presetFor("review-flows"),
				dir: promptDirOption(),
			});
			const selection = await effectivePromptSelection(prompt);
			return {
				prompt,
				selection,
				agent: options.createReviewAgent
					? agentForSelection(selection)
					: layerAgent,
			};
		},
		analyse: options.analyseCode ?? analyseCode,
		timeoutSeconds: agentAttemptTimeoutSeconds(options.config),
		onMarked: ({ flows, before, files }) => {
			if (!fallbackState) return;
			analytics.stepsMarked(fallbackState, flows, before);
			analytics.filesMarked(fallbackState, files.before, files.after, "flows");
		},
		onBuildEnd: ({ content, ...run }) => {
			if (fallbackState) analytics.flowsGenerated(fallbackState, run, content);
		},
	});
	options.shutdown?.addEventListener("abort", () => flows.stop());
	const analytics = new ReviewAnalytics({
		recorder: options.analytics ?? null,
		readState: currentState,
		finalDiff: () => currentExpandedDiff ?? currentDiff,
		isIgnored: ignoreMatcher(options.config?.diff?.ignore ?? []),
		readFlows: flows.read,
		author: () => currentMr?.author,
		syncedFrom: options.syncedFrom ?? null,
	});

	async function descriptionMedia(request: Request): Promise<Response> {
		if (request.method !== "GET") return emptyResponse(404);
		const url = new URL(request.url);
		const upload = parseDescriptionUpload(url.pathname);
		if (!upload) return emptyResponse(404);

		const state = await currentState();
		const target = validatedGitLabProjectApi(state.mr);
		if (!target) {
			return jsonResponse(
				{ error: "GitLab media project metadata is invalid" },
				503,
			);
		}

		const gitHost = options.gitHost;
		if (!gitHost?.getGitLabAuthToken) {
			return jsonResponse(
				{ error: "Authenticated GitLab media is unsupported by this host" },
				503,
			);
		}
		let authToken: string | null;
		try {
			authToken = await gitHost.getGitLabAuthToken(target.hostname);
		} catch {
			authToken = null;
		}
		const token = authToken?.trim();
		if (!token || /[\r\n]/.test(token)) {
			return jsonResponse({ error: "GitLab auth token unavailable" }, 503);
		}

		const upstreamUrl = new URL(
			`${target.pathPrefix}/api/v4/projects/${encodeProjectPath(
				state.mr.projectPath,
			)}/uploads/${upload.secret}/${encodeURIComponent(upload.filename)}`,
			target.origin,
		);
		const headers = new Headers({ "PRIVATE-TOKEN": token });
		const range = request.headers.get("range");
		if (range !== null) headers.set("Range", range);

		let upstream: Response;
		try {
			upstream = await (options.gitLabMediaFetch ?? fetch)(upstreamUrl, {
				method: "GET",
				headers,
				redirect: "manual",
				signal: request.signal,
			});
		} catch {
			return jsonResponse({ error: "GitLab media request failed" }, 502);
		}
		if (upstream.status >= 300 && upstream.status < 400) {
			return jsonResponse({ error: "GitLab media request failed" }, 502);
		}

		const responseHeaders = new Headers();
		for (const name of [
			"content-type",
			"content-length",
			"content-range",
			"accept-ranges",
			"cache-control",
			"etag",
			"last-modified",
		]) {
			const value = upstream.headers.get(name);
			if (value !== null) responseHeaders.set(name, value);
		}
		return new Response(upstream.body, {
			status: upstream.status,
			headers: responseHeaders,
		});
	}

	async function saveState(next: ReviewState): Promise<void> {
		const validated = ReviewStateSchema.parse(next);
		if (options.store) {
			fallbackState = await options.store.mutate((current) => ({
				...(current ?? validated),
				layers: validated.layers,
				viewedFiles: validated.viewedFiles,
			}));
			return;
		}
		fallbackState = validated;
	}

	/** One in-flight turn per chat. Different chats stream in parallel. */
	const activeTurns = new Map<string, AbortController>();
	const activeCommentGenerations = new Map<string, AbortController>();

	async function mutateDrafts(
		mutator: (drafts: Draft[]) => Draft[],
	): Promise<ReviewState> {
		const base = await currentState();
		const apply = (current: ReviewState | null): ReviewState => {
			const source = current ?? base;
			return ReviewStateSchema.parse({
				...source,
				drafts: mutator(source.drafts.map((draft) => ({ ...draft }))),
			});
		};
		const next = options.store
			? await options.store.mutate((current) => apply(current))
			: apply(base);
		fallbackState = next;
		return next;
	}

	async function mutateState(
		mutator: (state: ReviewState) => ReviewState,
	): Promise<ReviewState> {
		const base = await currentState();
		const apply = (current: ReviewState | null): ReviewState =>
			ReviewStateSchema.parse(mutator(current ?? base));
		const next = options.store
			? await options.store.mutate((current) => apply(current))
			: apply(base);
		fallbackState = next;
		return next;
	}

	function requireChat(state: ReviewState, chatId: string): ChatMeta | null {
		return state.chats.find((chat) => chat.id === chatId) ?? null;
	}

	async function bindChatSelection(
		state: ReviewState,
		chatId: string,
		hasTranscript: boolean,
	): Promise<{ state: ReviewState; chat: ChatMeta }> {
		let chat = requireChat(state, chatId);
		if (!chat) throw new Error(`Unknown chat: ${chatId}`);
		if (chat.agent === null && options.createReviewAgent) {
			const binding =
				hasTranscript || chat.sessionId !== null
					? defaultSelection()
					: await slotSelection(
							chat.kind === "one-pager"
								? "review-one-pager-chat"
								: "review-chat",
						);
			state = await mutateState((base) => ({
				...base,
				chats: base.chats.map((entry) =>
					entry.id === chatId && entry.agent === null
						? { ...entry, ...binding }
						: entry,
				),
			}));
			chat = requireChat(state, chatId);
			if (!chat) throw new Error(`Unknown chat: ${chatId}`);
		}
		return { state, chat };
	}

	function diffForDraft(draft: Draft): ParsedFileDiff | null {
		const selection = draft.selection;
		if (draft.filePath !== selection.path) return null;
		if (isMarkdownSelection(selection)) return null;
		return (
			currentDiff.find((file) => {
				const path = selection.side === "new" ? file.newPath : file.oldPath;
				return path === draft.filePath;
			}) ?? null
		);
	}

	function reviewRef(state: ReviewState): MrRef {
		return (
			options.ref ?? {
				host: state.mr.host,
				projectPath: state.mr.projectPath,
				iid: state.mr.iid,
			}
		);
	}

	async function refreshDiscussions(): Promise<void> {
		const host = options.gitHost;
		const current = await currentState();
		const ref = reviewRef(current);
		const fetcher: (() => Promise<HostDiscussion[]>) | null =
			options.getDiscussions ??
			(host?.listDiscussions
				? () => host.listDiscussions?.(ref) ?? Promise.resolve([])
				: null);
		if (!fetcher) return;
		try {
			fallbackDiscussions = await fetcher();
		} catch {
			// A successful post remains authoritative if refresh is temporarily unavailable.
		}
	}

	function approvalFetcher():
		| ((ref: MrRef) => Promise<MrApprovalState>)
		| null {
		const fetcher = options.gitHost?.fetchApprovalState;
		return fetcher
			? (fetcher.bind(options.gitHost) as (
					ref: MrRef,
				) => Promise<MrApprovalState>)
			: null;
	}

	async function refreshApproval(): Promise<MrApprovalState | null> {
		const fetcher = approvalFetcher();
		if (!fetcher) return null;
		try {
			return await fetcher(reviewRef(await currentState()));
		} catch {
			return null;
		}
	}

	async function approval(request: Request): Promise<Response> {
		const state = await currentState();
		const ref = reviewRef(state);
		if (request.method === "GET") {
			const fetcher = approvalFetcher();
			if (!fetcher) {
				return jsonResponse({ error: "Approval host is unavailable" }, 503);
			}

			try {
				const answer = await fetcher(ref);
				analytics.approvalRead(state, answer, fallbackDiscussions);
				return jsonResponse(answer);
			} catch (error) {
				return jsonResponse({ error: errorMessage(error) }, 502);
			}
		}

		const body = await parseBody(request);
		if (!body) return jsonResponse({ error: "Expected a JSON object" }, 400);
		const action = body.action;
		if (action !== "approve" && action !== "unapprove") {
			return jsonResponse(
				{ error: 'Action must be "approve" or "unapprove"' },
				400,
			);
		}
		const mutate =
			action === "approve"
				? options.gitHost?.approveMr
				: options.gitHost?.unapproveMr;
		if (!mutate) {
			return jsonResponse({ error: "Approval host is unavailable" }, 503);
		}

		if (action === "approve") analytics.approvalSent();
		try {
			const answer = await mutate.call(options.gitHost, ref);
			if (action === "approve")
				analytics.approved(state, answer, fallbackDiscussions);
			else analytics.unapproved(state);
			return jsonResponse(answer);
		} catch (error) {
			analytics.approvalFailed();
			return jsonResponse({ error: errorMessage(error) }, 502);
		}
	}

	function reviewMrFetcher():
		| ((ref: MrRef) => Promise<ReviewMergeRequest>)
		| null {
		if (options.fetchMr) return options.fetchMr;
		const fetcher = options.gitHost?.fetchMr;
		return fetcher
			? (fetcher.bind(options.gitHost) as (
					ref: MrRef,
				) => Promise<ReviewMergeRequest>)
			: null;
	}

	async function refreshHead(): Promise<Response> {
		const state = await currentState();
		const fetcher = reviewMrFetcher();
		if (!options.vcs || !fetcher)
			return jsonResponse({ error: "MR refresh is unavailable" }, 503);
		const mr = await fetcher(reviewRef(state));
		const freshness = await compareReviewHead({
			vcs: options.vcs,
			state,
			mr,
		});
		analytics.freshnessRead(freshness.stale);
		return jsonResponse({
			...freshness,
			currentHeadSha: state.revision.headSha,
			newCommits: freshness.newCommitCount,
		});
	}
	async function syncInternal(): Promise<Response> {
		const state = (await options.store?.read()) ?? fallbackState;
		if (!state) throw new Error("Review state is unavailable");
		const fetcher = reviewMrFetcher();
		if (!options.vcs || !fetcher)
			return jsonResponse({ error: "MR sync is unavailable" }, 503);
		const ref = reviewRef(state);
		const mr = await fetcher(ref);
		const host = options.gitHost;
		const discussionFetcher =
			options.getDiscussions ??
			(host?.listDiscussions
				? () => host.listDiscussions?.(ref) ?? Promise.resolve([])
				: null);
		let discussions: HostDiscussion[] | undefined;
		if (discussionFetcher) {
			try {
				discussions = await discussionFetcher();
			} catch (error) {
				return jsonResponse(
					{ error: `Unable to refresh discussions: ${errorMessage(error)}` },
					502,
				);
			}
		}
		const fetchedRefs = mr.diffRefs;
		const refsMatch =
			fetchedRefs !== undefined &&
			fetchedRefs.baseSha === state.revision.diffRefs.baseSha &&
			fetchedRefs.startSha === state.revision.diffRefs.startSha &&
			fetchedRefs.headSha === state.revision.diffRefs.headSha;
		if (mr.headSha === state.revision.headSha && refsMatch) {
			const result = await syncReviewMetadata({
				ref,
				mr: { ...mr, description: mr.description ?? "" },
				state,
				store: options.store,
			});
			fallbackState = result;
			currentMr = mr;
			if (discussions !== undefined) fallbackDiscussions = discussions;
			return jsonResponse(
				await apiState({
					discussions,
					diff: currentDiff,
					skipDiscussionFetch: true,
					skipLayerGeneration: true,
				}),
			);
		}
		// The agents work in the worktree, which the sync removes.
		flows.stop({ kind: "pr-changed", detail: null });
		const previousDiff = currentLayerDiff;
		const result = await syncReview({
			vcs: options.vcs,
			ref,
			mr: { ...mr, description: mr.description ?? "" },
			state,
			previousDiff,
			store: options.store,
			repoRoot: state.repoRoot,
			worktreePath: state.worktreePath,
			config: options.config,
		});
		currentDiff = parseFileDiffs(result.diff);
		currentLayerDiff = result.diff;
		currentExpandedDiff = parseFileDiffs(result.fullDiff);
		hiddenSnapshot = null;
		currentMr = mr;
		fallbackState = result.state;
		analytics.synced(state, result.state);
		initialLayerRunAllowed = false;
		if (discussions !== undefined) fallbackDiscussions = discussions;
		return jsonResponse(
			await apiState({
				discussions,
				skipDiscussionFetch: true,
			}),
		);
	}
	async function sync(): Promise<Response> {
		return serializeDisplayMutation(syncInternal);
	}

	function startLayerGeneration(
		force: boolean,
	): Promise<LayerGenerationResult> | null {
		if (!options.createReviewAgent && !layerAgent) return null;
		if (layerRun) return layerRun;
		const run = (async (): Promise<LayerGenerationResult> => {
			const startedAt = Date.now();
			const state = await currentState();
			if (!force && state.layerStatus !== "pending") {
				return { state, doc: null, runId: "cached", attempts: 0 };
			}
			const { agent: runAgent, selection } = await agentForSlot(
				reviewLayerPromptName(state.mode),
				layerAgent,
			);
			if (!runAgent) throw new Error("Review layer agent is unavailable");
			const generationRevision = state.revision;
			const result = await generateLayers({
				agent: runAgent,
				state,
				store: options.store,
				paths: options.paths,
				diff: currentLayerDiff,
				parsedDiff: currentDiff,
				getDiscussions: options.getDiscussions,
				discussions: fallbackDiscussions,
				vcs: options.vcs,
				issues: options.issues,
				config: options.config,
				mr: currentMr,
				promptSourceDir: options.promptSourceDir,
				promptText: options.promptText,
				promptPreset: presetFor(reviewLayerPromptName(state.mode)),
				onState: (next) => {
					// Without a store, prevent an old run's observer callback from
					// replacing the in-memory state after sync.
					if (
						!fallbackState ||
						sameRevision(fallbackState.revision, generationRevision)
					) {
						fallbackState = next;
					}
				},
			});
			const latest = await currentState();
			if (!sameRevision(latest.revision, generationRevision)) {
				return { ...result, state: latest, doc: null };
			}
			analytics.layersGenerated(result.state, {
				startedAt,
				status: result.state.layerStatus === "ready" ? "ready" : "failed",
				agent: selection,
				isFirst: state.layers.length === 0,
			});
			return result;
		})();
		let tracked: Promise<LayerGenerationResult>;
		tracked = run.finally(() => {
			if (layerRun === tracked) layerRun = null;
		});
		layerRun = tracked;
		return tracked;
	}

	async function layerStream(force: boolean): Promise<Response> {
		async function* frames(): AsyncIterable<SseFrame> {
			if (!options.createReviewAgent && !layerAgent) {
				yield {
					event: "status",
					data: { status: "unavailable" },
				};
				yield {
					event: "error",
					data: { message: "Review layer agent is unavailable" },
				};
				yield { event: "done", data: { status: "failed" } };
				return;
			}
			yield { event: "status", data: { status: "running" } };
			try {
				const result = await startLayerGeneration(force);
				if (!result) {
					yield {
						event: "error",
						data: { message: "Review layer agent is unavailable" },
					};
					yield { event: "done", data: { status: "failed" } };
					return;
				}
				yield {
					event: "status",
					data: {
						status: result.state.layerStatus,
						error: result.state.layerError,
						layers: result.state.layers,
					},
				};
				if (result.state.layerStatus === "failed") {
					yield {
						event: "error",
						data: { message: result.state.layerError },
					};
				}
				yield {
					event: "done",
					data: {
						status: result.state.layerStatus,
						layers: result.state.layers,
					},
				};
			} catch (error) {
				yield {
					event: "error",
					data: {
						message: error instanceof Error ? error.message : String(error),
					},
				};
				yield { event: "done", data: { status: "failed" } };
			}
		}
		return sseResponse(frames());
	}

	async function chat(request: Request): Promise<Response> {
		const input = validateChatRequest(await parseBody(request));
		if (typeof input === "string") return chatErrorStream(input);

		const store = options.store;
		if (!store) return chatErrorStream("Review store is unavailable");
		if (activeTurns.has(input.chatId))
			return chatErrorStream("Chat turn already in progress");
		const controller = new AbortController();
		activeTurns.set(input.chatId, controller);
		const release = () => {
			if (activeTurns.get(input.chatId) === controller)
				activeTurns.delete(input.chatId);
			activeOnePagerTurns.delete(input.chatId);
		};
		let expanded: {
			message: string;
			skills: SkillRef[];
			invocations: SkillToken[];
		};
		try {
			const candidates = findSkillTokenCandidates(input.message);
			const names = [
				...new Set(candidates.map((candidate) => candidate.name)),
			].filter((name) => SKILL_NAME_PATTERN.test(name));
			expanded =
				options.skillStore && names.length > 0
					? expandSkillTokens(
							input.message,
							await options.skillStore.expansions(names),
						)
					: { message: input.message, skills: [], invocations: [] };
		} catch (error) {
			release();
			return chatErrorStream(errorMessage(error));
		}
		if (expanded.message.trim() === "") {
			release();
			return chatErrorStream("Chat message must not be empty");
		}

		let agent: ReviewAgent | undefined;
		let chatState: ReviewState;
		let chat: ChatMeta;
		let onePager: OnePagerLocation | undefined;
		let onePagerText: string | null = null;
		try {
			chatState = await currentState();
			const selectedChat = requireChat(chatState, input.chatId);
			if (!selectedChat) {
				release();
				return chatErrorStream(`Unknown chat: ${input.chatId}`);
			}
			chat = selectedChat;
			if (chat.kind === "review" && input.tags.some(isOnePagerChatTag)) {
				release();
				return chatErrorStream("One pager tags require a one pager chat");
			}
			if (chat.kind === "one-pager") {
				if (!(await featureFlags())["one-pager"]) {
					release();
					return chatErrorStream("One pager feature is disabled");
				}
				if (input.tags.some((tag) => !isOnePagerChatTag(tag))) {
					release();
					return chatErrorStream("One pager chats accept only one pager tags");
				}
				if (onePagerRun) {
					release();
					return chatErrorStream("Wait for the one pager to finish generating");
				}
				onePager = onePagerLocation(onePagerDirFor(chatState));
				if (activeOnePagerTurns.size > 0) {
					release();
					return chatErrorStream("Wait for the other one pager chat to finish");
				}
				activeOnePagerTurns.add(input.chatId);
				const document = await readOnePager(onePager.documentPath);
				if (!document) {
					release();
					return chatErrorStream(
						"Create the one pager before chatting about it",
					);
				}
				onePagerText = document.markdown;
			}
			if (!options.createReviewAgent && !chatAgent) {
				release();
				return chatErrorStream("Review chat agent is unavailable");
			}
			if (chat.agent === null && options.createReviewAgent) {
				const entries = await store.readChat(input.chatId);
				const binding = await bindChatSelection(
					chatState,
					input.chatId,
					entries.length > 0,
				);
				chatState = binding.state;
				chat = binding.chat;
			}
			if (chat.title === "") {
				const title = deriveChatTitle(input.message);
				chatState = await mutateState((base) => ({
					...base,
					chats: base.chats.map((entry) =>
						entry.id === input.chatId ? { ...entry, title } : entry,
					),
				}));
				const titledChat = requireChat(chatState, input.chatId);
				if (!titledChat) {
					release();
					return chatErrorStream(`Unknown chat: ${input.chatId}`);
				}
				chat = titledChat;
			}
			agent = options.createReviewAgent
				? chat.agent === null
					? undefined
					: agentForSelection({
							agent: chat.agent,
							model: chat.model,
							effort: chat.effort,
						})
				: chatAgent;
			if (!agent) {
				release();
				return chatErrorStream("Review chat agent is unavailable");
			}
		} catch (error) {
			release();
			return chatErrorStream(errorMessage(error));
		}

		const runAgent = agent;
		if (!runAgent) {
			release();
			return chatErrorStream("Review chat agent is unavailable");
		}
		if (options.skillStore && expanded.skills.length > 0) {
			try {
				await options.skillStore.touch(
					expanded.skills.map((skill) => skill.name),
				);
			} catch (error) {
				logger.warn("review.skills.touch-failed", {
					error: errorMessage(error),
				});
			}
		}
		const queue = createSseFrameQueue();
		const startedAt = Date.now();
		const turn: { onEnd?: EndMessage } = {};
		const run = runChatTurn({
			onStart: (transcript) => {
				turn.onEnd = analytics.messageSent(
					chatState,
					chat,
					transcript,
					input.tags,
				);
			},
			agent: runAgent,
			store,
			state: chatState,
			chatId: input.chatId,
			paths: options.paths,
			promptSourceDir: options.promptSourceDir,
			promptText: chat.kind === "one-pager" ? undefined : options.promptText,
			promptPreset: presetFor(
				chat.kind === "one-pager" ? "review-one-pager-chat" : "review-chat",
			),
			tags: input.tags,
			message: expanded.message,
			sourceText: input.message,
			skillInvocations: expanded.invocations,
			skills: expanded.skills,
			openFile: input.openFile,
			discussions: fallbackDiscussions,
			signal: controller.signal,
			onEvent: (event) => {
				const frame = chatEventFrame(event);
				if (frame) queue.push(frame);
			},
			...(onePager
				? {
						onePager: {
							documentPath: onePager.documentPath,
							documentDir: onePager.documentDir,
						},
					}
				: {}),
		});
		const finish = () => {
			release();
			queue.close();
		};
		void run.then(
			(result) => {
				turn.onEnd?.(
					controller.signal.aborted
						? "stopped"
						: result.error
							? "failed"
							: "complete",
					result.text !== "",
				);
				const document = onePager?.documentPath;
				if (document)
					analytics.onePagerChatted(
						chatState,
						{ startedAt, agent: chat },
						async () =>
							(await readOnePager(document))?.markdown !== onePagerText,
					);
				if (
					result.error &&
					!result.events.some((event) => event.kind === "error")
				) {
					queue.push({
						event: "error",
						data: { message: result.error },
					});
				}
				finish();
			},
			(error) => {
				turn.onEnd?.("failed", false);
				queue.push({
					event: "error",
					data: { message: errorMessage(error) },
				});
				finish();
			},
		);

		async function* frames(): AsyncIterable<SseFrame> {
			for await (const frame of queue.frames()) yield frame;
		}
		return sseResponse(frames());
	}

	async function cancelChat(request: Request): Promise<Response> {
		const body = await parseBody(request);
		const chatId = body?.chatId;
		if (typeof chatId !== "string" || !CHAT_ID_PATTERN.test(chatId))
			return jsonResponse({ error: "Chat id is invalid" }, 400);
		activeTurns.get(chatId)?.abort();
		return emptyResponse(204);
	}

	async function chatHistory(url: URL): Promise<Response> {
		const chatId = url.searchParams.get("chatId");
		if (!chatId || !CHAT_ID_PATTERN.test(chatId))
			return jsonResponse({ error: "Chat id is invalid" }, 400);
		const state = await currentState();
		if (!requireChat(state, chatId))
			return jsonResponse({ error: `Unknown chat: ${chatId}` }, 404);
		return jsonResponse(
			options.store ? await options.store.readChat(chatId) : [],
		);
	}
	async function cancelCommentFromChat(draftId: string): Promise<Response> {
		const generation = activeCommentGenerations.get(draftId);
		if (!generation) {
			return jsonResponse({ error: "No comment generation in progress" }, 404);
		}
		generation.abort();
		return emptyResponse(204);
	}
	async function createChat(request: Request): Promise<Response> {
		let body: unknown = null;
		if (request.body !== null) {
			try {
				body = await request.json();
			} catch {
				return jsonResponse({ error: "Chat kind is invalid" }, 400);
			}
		}
		const parsed = z
			.object({ kind: ChatKindSchema.optional() })
			.safeParse(body ?? {});
		if (!parsed.success)
			return jsonResponse({ error: "Chat kind is invalid" }, 400);
		const kind = parsed.data.kind ?? "review";
		try {
			if (kind === "one-pager" && !(await featureFlags())["one-pager"]) {
				return jsonResponse({ error: "Feature disabled" }, 404);
			}

			const state = await currentState();
			const location =
				kind === "one-pager" ? onePagerLocation(onePagerDirFor(state)) : null;
			if (location && !(await readOnePager(location.documentPath))) {
				return jsonResponse(
					{
						error: "Create the one pager before starting a one pager chat",
					},
					409,
				);
			}

			const binding =
				kind === "one-pager"
					? await slotSelection("review-one-pager-chat")
					: options.createReviewAgent
						? await slotSelection("review-chat")
						: { agent: null, model: null, effort: null };
			const chat = createChatMeta(undefined, binding, kind);
			const next = await mutateState((base) => ({
				...base,
				chats: [...base.chats, chat],
				...(kind === "one-pager"
					? { activeOnePagerChatId: chat.id }
					: { activeChatId: chat.id }),
			}));
			// The page makes the first chat about the one pager by itself.
			const isAuto =
				kind === "one-pager" && !state.chats.some((each) => each.kind === kind);
			analytics.chatCreated(next, chat, isAuto ? "auto" : "button");
			return jsonResponse(
				{
					chats: next.chats,
					activeChatId: next.activeChatId,
					activeOnePagerChatId: next.activeOnePagerChatId,
				},
				201,
			);
		} catch (error) {
			return promptErrorResponse(error);
		}
	}

	async function explainComment(request: Request): Promise<Response> {
		const input = validateExplainRequest(await parseBody(request));
		if (typeof input === "string") return jsonResponse({ error: input }, 400);
		const discussion = fallbackDiscussions.find(
			(entry) => entry.id === input.discussionId,
		);
		if (!discussion) {
			return jsonResponse(
				{ error: `Unknown discussion: ${input.discussionId}` },
				404,
			);
		}
		try {
			const prefix =
				options.explainPromptText ??
				(await loadPrompt("review-explain-comment", {
					preset: presetFor("review-explain-comment"),
					dir: options.promptSourceDir,
				}));
			const diffs = [currentExpandedDiff ?? [], currentDiff];
			const message = buildExplainMessage({ prefix, discussion, diffs });
			const binding = options.createReviewAgent
				? await slotSelection("review-chat")
				: { agent: null, model: null, effort: null };
			const chat: ChatMeta = {
				...createChatMeta(undefined, binding),
				title: explainChatTitle(discussion),
			};
			const next = await mutateState((base) => ({
				...base,
				chats: [...base.chats, chat],
				activeChatId: chat.id,
			}));
			analytics.chatCreated(next, chat, "explain");
			return jsonResponse(
				{
					chatId: chat.id,
					chats: next.chats,
					activeChatId: next.activeChatId,
					message,
				},
				201,
			);
		} catch (error) {
			return promptErrorResponse(error);
		}
	}

	async function selectChat(request: Request): Promise<Response> {
		const body = await parseBody(request);
		const chatId = body?.chatId;
		if (typeof chatId !== "string" || !CHAT_ID_PATTERN.test(chatId))
			return jsonResponse({ error: "Chat id is invalid" }, 400);
		const state = await currentState();
		const chat = requireChat(state, chatId);
		if (!chat) return jsonResponse({ error: `Unknown chat: ${chatId}` }, 404);
		await mutateState((base) =>
			chat.kind === "one-pager"
				? { ...base, activeOnePagerChatId: chatId }
				: { ...base, activeChatId: chatId },
		);
		return emptyResponse(204);
	}

	async function commentDraft(request: Request): Promise<Response> {
		const input = validateCommentDraftRequest(await parseBody(request));
		if (typeof input === "string") return jsonResponse({ error: input }, 400);

		const draft: Draft = {
			id: crypto.randomUUID(),
			body: "",
			selection: input.selection,
			filePath: input.filePath,
			status: "draft",
			error: null,
			postedDiscussionId: null,
			staleSince: null,
		};
		try {
			const next = await mutateDrafts((drafts) => [...drafts, draft]);
			analytics.commentOpened(next, draft);
			return jsonResponse(draft, 201);
		} catch (error) {
			return jsonResponse({ error: errorMessage(error) }, 500);
		}
	}

	async function commentFromChat(
		request: Request,
		draftId: string,
	): Promise<Response> {
		const body = await parseBody(request);
		const chatId = body?.chatId;
		if (typeof chatId !== "string" || !CHAT_ID_PATTERN.test(chatId)) {
			return commentSseError("Chat id is invalid", 400);
		}

		const store = options.store;
		if (!store) return commentSseError("Review store is unavailable", 503);

		let state = await currentState();
		const draft = state.drafts.find((candidate) => candidate.id === draftId);
		if (!draft) return commentSseError("Draft not found", 404);
		if (draft.status === "posted") {
			return commentSseError("Posted comments cannot be edited", 409);
		}
		if (draft.status === "sending") {
			return commentSseError("Comment is sending", 409);
		}
		if (activeCommentGenerations.has(draftId)) {
			return commentSseError("Comment is already generating", 409);
		}

		let chat = state.chats.find((candidate) => candidate.id === chatId);
		if (!chat) return commentSseError(`Unknown chat: ${chatId}`, 404);
		if (activeTurns.has(chatId)) {
			return commentSseError("Wait for the chat reply to finish", 409);
		}

		const entries = await store.readChat(chatId);
		if (
			!entries.some(
				(entry) => entry.role === "assistant" && entry.text.trim().length > 0,
			)
		) {
			return commentSseError("Selected chat has no replies yet", 409);
		}

		let promptText: string;
		let agent: ReviewAgent | undefined;
		try {
			const binding = await bindChatSelection(
				state,
				chatId,
				entries.length > 0,
			);
			state = binding.state;
			chat = binding.chat;
			const persistedSelection =
				chat.agent === null
					? undefined
					: {
							agent: chat.agent,
							model: chat.model,
							effort: chat.effort,
						};
			const prompt = await readPrompt("review-comment-from-chat", {
				preset: presetFor("review-comment-from-chat"),
				dir: promptDirOption(),
			});
			promptText = prompt.text;
			agent = options.createReviewAgent
				? agentForSelection(
						persistedSelection ?? (await effectivePromptSelection(prompt)),
					)
				: options.reviewAgent;
		} catch (error) {
			return commentSseError(errorMessage(error), 500);
		}
		if (!agent) return commentSseError("Review agent is unavailable", 503);
		const commentAgent = agent;

		const controller = new AbortController();
		activeCommentGenerations.set(draftId, controller);
		let removeDisconnectListener: (() => void) | undefined;
		try {
			const chatIndex = state.chats
				.filter((candidate) => candidate.kind === chat.kind)
				.findIndex((candidate) => candidate.id === chatId);
			const chatLabel = chat.title || `New chat ${chatIndex + 1}`;
			const conversationMarkdown = buildCommentConversationMarkdown({
				draft,
				chatLabel,
				entries,
				diffs: [currentExpandedDiff ?? [], currentDiff],
			});
			const promptRoot =
				options.paths?.promptDir ??
				join(dirname(state.worktreePath), "review-layers", "prompt");
			const runDir = join(
				promptRoot,
				`comment-from-chat-${crypto.randomUUID()}`,
			);
			const abort = () => controller.abort();
			if (request.signal.aborted) abort();
			else {
				request.signal.addEventListener("abort", abort, { once: true });
				removeDisconnectListener = () =>
					request.signal.removeEventListener("abort", abort);
			}

			const onEnd = analytics.commentFromChatStarted(state, draft, chatId);
			async function* frames(): AsyncIterable<SseFrame> {
				let status: "ok" | "failed" | "stopped" = "stopped";
				let length: number | null = null;
				try {
					const outcome = await runCommentFromChat({
						agent: commentAgent,
						worktreePath: state.worktreePath,
						runDir,
						promptText,
						conversationMarkdown,
						timeoutMs:
							options.commentFromChatTimeoutMs ?? COMMENT_FROM_CHAT_TIMEOUT_MS,
						signal: controller.signal,
					});
					if (outcome.status === "ok") {
						const latest = await currentState();
						const latestDraft = latest.drafts.find(
							(candidate) => candidate.id === draftId,
						);
						if (
							!latestDraft ||
							latestDraft.status === "posted" ||
							latestDraft.status === "sending"
						) {
							yield { event: "done", data: { status: "stopped" } };
							return;
						}
						const persisted = await mutateDrafts((drafts) =>
							drafts.map((candidate) =>
								candidate.id === draftId &&
								candidate.status !== "posted" &&
								candidate.status !== "sending"
									? {
											...candidate,
											body: appendGeneratedBody(candidate.body, outcome.text),
											status: "draft",
											error: null,
										}
									: candidate,
							),
						);
						const updated = persisted.drafts.find(
							(candidate) => candidate.id === draftId,
						);
						if (
							!updated ||
							updated.status === "posted" ||
							updated.status === "sending"
						) {
							yield { event: "done", data: { status: "stopped" } };
							return;
						}
						status = "ok";
						length = outcome.text.length;
						yield { event: "done", data: { status: "ok", draft: updated } };
						return;
					}
					if (outcome.status === "failed") {
						status = "failed";
						yield { event: "error", data: { message: outcome.error } };
						yield {
							event: "done",
							data: { status: "failed", error: outcome.error },
						};
						return;
					}
					yield { event: "done", data: { status: "stopped" } };
				} catch (error) {
					const message = errorMessage(error);
					status = "failed";
					yield { event: "error", data: { message } };
					yield { event: "done", data: { status: "failed", error: message } };
				} finally {
					onEnd(status, length);
					removeDisconnectListener?.();
					if (activeCommentGenerations.get(draftId) === controller) {
						activeCommentGenerations.delete(draftId);
					}
				}
			}

			return sseResponse(frames(), undefined, abort);
		} catch (error) {
			removeDisconnectListener?.();
			activeCommentGenerations.delete(draftId);
			controller.abort();
			return commentSseError(errorMessage(error), 500);
		}
	}
	async function updateComment(
		request: Request,
		draftId: string,
	): Promise<Response> {
		const body = await parseBody(request);
		const bodyText = body?.body;
		if (typeof bodyText !== "string") {
			return jsonResponse({ error: "Comment body must be a string" }, 400);
		}
		const state = await currentState();
		const existing = state.drafts.find((draft) => draft.id === draftId);
		if (!existing) return jsonResponse({ error: "Draft not found" }, 404);
		if (existing.status === "posted")
			return jsonResponse({ error: "Posted comments cannot be edited" }, 409);
		if (activeCommentGenerations.has(draftId))
			return jsonResponse({ error: "Comment is generating" }, 409);
		const next = await mutateDrafts((drafts) => {
			const index = drafts.findIndex((draft) => draft.id === draftId);
			if (index < 0) return drafts;
			const current = drafts[index];
			if (!current) return drafts;
			drafts[index] = {
				...current,
				body: bodyText,
				status: "draft",
				error: null,
			};
			return drafts;
		});
		return jsonResponse(next.drafts.find((draft) => draft.id === draftId));
	}

	async function deleteComment(draftId: string): Promise<Response> {
		const generation = activeCommentGenerations.get(draftId);
		generation?.abort();
		activeCommentGenerations.delete(draftId);
		const state = await currentState();
		if (!state.drafts.some((draft) => draft.id === draftId))
			return jsonResponse({ error: "Draft not found" }, 404);
		await mutateDrafts((drafts) =>
			drafts.filter((draft) => draft.id !== draftId),
		);
		return emptyResponse(204);
	}

	function formatMarkdownCommentBody(
		draft: Draft,
		selection: MarkdownSelection,
	): string {
		const lineRange =
			selection.startLine === selection.endLine
				? `${selection.startLine}`
				: `${selection.startLine}-${selection.endLine}`;
		const quotedLines = selection.quote
			.split("\n")
			.map((line) => `> ${line}`)
			.join("\n");
		return `**${draft.filePath}:${lineRange}**\n\n${quotedLines}\n\n${draft.body}`;
	}

	async function sendComment(draftId: string): Promise<Response> {
		const fail = (message: string, status: number): Response =>
			commentSseError(message, status);

		const markFailed = async (message: string): Promise<void> => {
			await mutateDrafts((drafts) =>
				drafts.map((candidate) =>
					candidate.id === draftId
						? { ...candidate, status: "failed", error: message }
						: candidate,
				),
			);
		};

		try {
			const state = await currentState();
			const draft = state.drafts.find((candidate) => candidate.id === draftId);
			if (!draft) return fail("Draft not found", 404);
			if (draft.status === "posted")
				return fail("Comment is already posted", 409);
			if (activeCommentGenerations.has(draftId))
				return fail("Comment is generating", 409);

			let discussionInput: CreateDiscussionInput;
			if (isMarkdownSelection(draft.selection)) {
				discussionInput = {
					ref: reviewRef(state),
					body: formatMarkdownCommentBody(draft, draft.selection),
				};
			} else {
				const file = diffForDraft(draft);
				if (!file) {
					const message = "Draft position does not match the current diff";
					await markFailed(message);
					return fail(message, 400);
				}

				try {
					selectDiffLines(draft.selection, file);
				} catch (error) {
					const message = errorMessage(error);
					await markFailed(message);
					return fail(message, 400);
				}

				discussionInput = {
					ref: reviewRef(state),
					body: draft.body,
					selection: {
						path: draft.selection.path,
						side: draft.selection.side,
						startLine: draft.selection.startLine,
						endLine: draft.selection.endLine,
					},
					parsedDiff: file,
					diffRefs: state.revision.diffRefs,
				};
			}

			if (!options.gitHost?.createDiscussion) {
				const message = "Discussion host is unavailable";
				await markFailed(message);
				return fail(message, 503);
			}

			await mutateDrafts((drafts) =>
				drafts.map((candidate) =>
					candidate.id === draftId
						? { ...candidate, status: "sending", error: null }
						: candidate,
				),
			);

			let discussion: HostDiscussion;
			try {
				discussion = await options.gitHost.createDiscussion(discussionInput);
			} catch (error) {
				const message = errorMessage(error);
				await markFailed(message);
				return fail(message, 502);
			}
			analytics.commentSent(state, draft);

			await refreshDiscussions();
			await mutateDrafts((drafts) =>
				drafts.map((candidate) =>
					candidate.id === draftId
						? {
								...candidate,
								status: "posted",
								error: null,
								postedDiscussionId: discussion.id,
							}
						: candidate,
				),
			);
			return commentSseResponse(200, [{ event: "done", data: { discussion } }]);
		} catch (error) {
			return fail(errorMessage(error), 500);
		}
	}

	async function whitespaceInternal(request: Request): Promise<Response> {
		const parsed = z
			.object({ showWhitespaceChanges: z.boolean() })
			.safeParse(await parseBody(request));
		if (!parsed.success)
			return jsonResponse({ error: parsed.error.message }, 400);

		const showWhitespaceChanges = parsed.data.showWhitespaceChanges;
		const state = await currentState();
		if (!showWhitespaceChanges && !options.vcs)
			return jsonResponse({ error: "Whitespace diff is unavailable" }, 503);
		if (!showWhitespaceChanges) await hiddenDiffVariants(state);
		const next = await mutateState((current) => ({
			...current,
			showWhitespaceChanges,
		}));
		const variants = await diffVariants(next);
		return jsonResponse({
			showWhitespaceChanges: next.showWhitespaceChanges,
			diff: variants.display,
		});
	}

	async function whitespace(request: Request): Promise<Response> {
		return serializeDisplayMutation(() => whitespaceInternal(request));
	}

	async function apiState(responseOptions?: {
		discussions?: HostDiscussion[];
		diff?: ParsedFileDiff[];
		skipDiscussionFetch?: boolean;
		skipLayerGeneration?: boolean;
	}): Promise<ReviewApiState> {
		const state = await currentState();
		const variants = responseOptions?.diff
			? { display: responseOptions.diff, full: responseOptions.diff }
			: await diffVariants(state);
		if (
			!responseOptions?.skipLayerGeneration &&
			initialLayerRunAllowed &&
			state.layerStatus === "pending" &&
			(options.createReviewAgent || layerAgent) &&
			!layerRun
		) {
			initialLayerRunAllowed = false;
			void startLayerGeneration(false)?.catch(() => undefined);
		}
		if (!responseOptions?.skipDiscussionFetch && options.getDiscussions) {
			try {
				fallbackDiscussions = await options.getDiscussions();
			} catch {
				// Discussions are supplementary; a host outage must not hide the diff.
			}
		}
		const approvalState = await refreshApproval();
		analytics.opened(
			state,
			approvalState,
			responseOptions?.discussions ?? fallbackDiscussions,
		);
		return {
			...state,
			diff: variants.display,
			discussions: responseOptions?.discussions ?? fallbackDiscussions,
			approval: approvalState,
			largeFileLineThreshold: threshold,
			busyChatIds: [...activeTurns.keys()],
		};
	}

	async function progress(request: Request): Promise<Response> {
		const body = await parseBody(request);
		if (!body) return jsonResponse({ error: "Expected a JSON object" }, 400);
		const state = await currentState();

		const applyProgress = (base: ReviewState): ReviewState => {
			const next: ReviewState = {
				...base,
				layers: base.layers.map((layer) => ({ ...layer })),
				viewedFiles: [...base.viewedFiles],
				collapsedDiscussionIds: [...base.collapsedDiscussionIds],
			};

			const layerId = typeof body.layerId === "string" ? body.layerId : null;
			if (layerId !== null && typeof body.done === "boolean") {
				const layer = next.layers.find((candidate) => candidate.id === layerId);
				if (!layer) throw new Error("Unknown layer");
				layer.done = body.done;
			}

			if (typeof body.viewedFile === "string" && body.viewedFile.length > 0) {
				if (!next.viewedFiles.includes(body.viewedFile))
					next.viewedFiles.push(body.viewedFile);
			}
			if (body.viewedFile && typeof body.viewedFile === "object") {
				const viewed = body.viewedFile as Record<string, unknown>;
				const path = typeof viewed.path === "string" ? viewed.path : null;
				if (path && viewed.viewed === false) {
					next.viewedFiles = next.viewedFiles.filter((item) => item !== path);
				} else if (path && !next.viewedFiles.includes(path)) {
					next.viewedFiles.push(path);
				}
			}
			const viewedFilesChange = body.viewedFiles;
			if (
				viewedFilesChange !== null &&
				typeof viewedFilesChange === "object" &&
				!Array.isArray(viewedFilesChange)
			) {
				const viewed = viewedFilesChange as Record<string, unknown>;
				if (Array.isArray(viewed.paths) && typeof viewed.viewed === "boolean") {
					const paths = new Set(
						viewed.paths.filter(
							(path): path is string =>
								typeof path === "string" && path.length > 0,
						),
					);
					if (viewed.viewed) {
						const existing = new Set(next.viewedFiles);
						for (const path of paths) {
							if (existing.has(path)) continue;
							next.viewedFiles.push(path);
							existing.add(path);
						}
					} else {
						next.viewedFiles = next.viewedFiles.filter(
							(path) => !paths.has(path),
						);
					}
				}
			}
			if (Array.isArray(body.collapsedDiscussionIds)) {
				next.collapsedDiscussionIds = [
					...new Set(
						body.collapsedDiscussionIds.filter(
							(id): id is string => typeof id === "string" && id.length > 0,
						),
					),
				];
			}
			return next;
		};

		let before = state;
		let next: ReviewState;
		if (options.store) {
			try {
				next = await options.store.mutate((current) => {
					before = current ?? state;
					return applyProgress(before);
				});
			} catch (error) {
				if (error instanceof Error && error.message === "Unknown layer")
					return jsonResponse({ error: error.message }, 404);
				throw error;
			}
		} else {
			next = applyProgress(state);
			await saveState(next);
		}
		analytics.filesMarked(next, before.viewedFiles, next.viewedFiles);
		analytics.layersMarked(before, next);
		return jsonResponse({
			layers: next.layers,
			viewedFiles: next.viewedFiles,
			collapsedDiscussionIds: next.collapsedDiscussionIds,
		});
	}

	async function file(request: Request): Promise<Response> {
		if (!options.worktreePath)
			return jsonResponse({ error: "Worktree unavailable" }, 503);
		const url = new URL(request.url);
		const requestedPath = url.searchParams.get("path");
		if (!requestedPath) return jsonResponse({ error: "Missing path" }, 400);
		const side: ReviewFileSide =
			url.searchParams.get("side") === "old" ? "old" : "new";
		try {
			if (side === "old" && options.getFileContents) {
				const root = await realpath(options.worktreePath);
				const candidate = validateReviewPath(root, requestedPath);
				await ensureReviewPathInside(root, candidate);
				const state = await currentState();
				const contents = await options.getFileContents({
					path: requestedPath,
					side,
					revision: state.revision.mergeBaseSha,
				});
				if (contents === null)
					return jsonResponse({ error: "File not found" }, 404);
				return new Response(contents, {
					headers: {
						"content-type": "text/plain; charset=utf-8",
						"cache-control": "no-store",
					},
				});
			}
			const path = await resolveReviewFilePath(
				options.worktreePath,
				requestedPath,
			);
			const contents = await readFile(path, "utf8");
			return new Response(contents, {
				headers: {
					"content-type": "text/plain; charset=utf-8",
					"cache-control": "no-store",
				},
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (
				message.includes("escapes worktree") ||
				message === "Invalid file path"
			) {
				return jsonResponse({ error: message }, 400);
			}
			return jsonResponse({ error: "File not found" }, 404);
		}
	}

	async function expandedFile(request: Request): Promise<Response> {
		const requestedPath = new URL(request.url).searchParams.get("path");
		if (!requestedPath) return jsonResponse({ error: "Missing path" }, 400);
		const state = await currentState();
		const variants = await diffVariants(state);
		// The old path of a copied file is also the path of another file, so match
		// only the path that the file list shows.
		const isRequested = (candidate: ParsedFileDiff) =>
			(candidate.newPath ?? candidate.oldPath) === requestedPath;
		const known = variants.display.find(isRequested);
		if (!known) return jsonResponse({ error: "File not found" }, 404);
		const expanded = variants.full.find(isRequested);
		return jsonResponse(expanded ?? known);
	}
	return async function reviewRoutes(request: Request): Promise<Response> {
		const url = new URL(request.url);
		if (
			(url.pathname === "/api" || url.pathname.startsWith("/api/")) &&
			!hasToken(request, options.token)
		) {
			return emptyResponse(401);
		}

		try {
			if (
				url.pathname === "/api/description-media" ||
				url.pathname.startsWith("/api/description-media/")
			) {
				return await descriptionMedia(request);
			}
			if (request.method === "GET" && url.pathname === "/api/state") {
				return jsonResponse(await apiState());
			}
			if (request.method === "GET" && url.pathname === "/api/version") {
				const status = await versionStatus;
				return jsonResponse({
					...status,
					autoOpen:
						status.updateAvailable &&
						status.latest !== null &&
						status.latest !== shownVersion,
				});
			}
			if (request.method === "POST" && url.pathname === "/api/version/shown") {
				const parsed = z
					.object({
						version: z
							.string()
							.regex(/^\d+\.\d+\.\d+$/)
							.refine((version) => version === version.trim()),
					})
					.strict()
					.safeParse(await parseBody(request));
				if (!parsed.success) {
					return jsonResponse({ error: parsed.error.message }, 400);
				}

				const status = await versionStatus;
				if (
					!status.updateAvailable ||
					status.latest === null ||
					parsed.data.version !== status.latest
				) {
					return jsonResponse(
						{ error: "Version is not the available latest release" },
						400,
					);
				}
				if (shownVersion === parsed.data.version) return emptyResponse(204);

				if (!options.persistConfig) {
					throw new Error("Config persistence is unavailable");
				}
				let pending = acknowledgementInFlight;
				if (!pending || pending.version !== parsed.data.version) {
					pending = {
						version: parsed.data.version,
						promise: options.persistConfig({
							updates: { lastShownVersion: parsed.data.version },
						}),
					};
					acknowledgementInFlight = pending;
				}
				try {
					await pending.promise;
					shownVersion = parsed.data.version;
				} finally {
					if (acknowledgementInFlight === pending) {
						acknowledgementInFlight = null;
					}
				}
				return emptyResponse(204);
			}
			if (
				request.method === "POST" &&
				url.pathname === "/api/diff/whitespace"
			) {
				return await whitespace(request);
			}
			if (
				(request.method === "GET" || request.method === "POST") &&
				url.pathname === "/api/approval"
			) {
				return approval(request);
			}
			if (
				(request.method === "GET" || request.method === "POST") &&
				url.pathname === "/api/refresh"
			) {
				return refreshHead();
			}
			if (request.method === "POST" && url.pathname === "/api/sync") {
				return sync();
			}
			if (request.method === "POST" && url.pathname === "/api/progress") {
				return await progress(request);
			}
			if (request.method === "GET" && url.pathname === "/api/file") {
				return file(request);
			}
			if (request.method === "GET" && url.pathname === "/api/diff") {
				return expandedFile(request);
			}
			if (request.method === "POST" && url.pathname === "/api/layers/observe") {
				return layerStream(false);
			}
			if (
				request.method === "POST" &&
				(url.pathname === "/api/layers/regenerate" ||
					url.pathname === "/api/layers/retry")
			) {
				return layerStream(true);
			}
			if (request.method === "GET" && url.pathname === "/api/chat") {
				return chatHistory(url);
			}
			if (request.method === "POST" && url.pathname === "/api/chat/cancel") {
				return cancelChat(request);
			}
			if (request.method === "POST" && url.pathname === "/api/chat") {
				return chat(request);
			}
			if (request.method === "POST" && url.pathname === "/api/chats") {
				return createChat(request);
			}
			if (request.method === "POST" && url.pathname === "/api/chats/active") {
				return selectChat(request);
			}
			if (request.method === "POST" && url.pathname === "/api/comments/draft") {
				return commentDraft(request);
			}
			if (
				request.method === "POST" &&
				url.pathname === "/api/comments/explain"
			) {
				return explainComment(request);
			}
			if (url.pathname.startsWith("/api/comments/")) {
				const suffix = url.pathname.slice("/api/comments/".length);
				const [encodedId, action, subaction] = suffix.split("/");
				if (
					!encodedId ||
					(action !== undefined &&
						action !== "send" &&
						action !== "from-chat") ||
					(action === "send" && subaction !== undefined) ||
					(action === "from-chat" &&
						subaction !== undefined &&
						subaction !== "cancel")
				) {
					return emptyResponse(404);
				}
				let draftId: string;
				try {
					draftId = decodeURIComponent(encodedId);
				} catch {
					if (
						request.method === "POST" &&
						(action === "send" ||
							(action === "from-chat" &&
								(subaction === undefined || subaction === "cancel")))
					) {
						return commentSseError("Invalid draft id", 400);
					}
					return jsonResponse({ error: "Invalid draft id" }, 400);
				}
				if (action === "send" && request.method === "POST")
					return sendComment(draftId);
				if (
					action === "from-chat" &&
					subaction === "cancel" &&
					request.method === "POST"
				) {
					return cancelCommentFromChat(draftId);
				}
				if (action === "from-chat" && !subaction && request.method === "POST")
					return commentFromChat(request, draftId);
				if (!action && request.method === "PUT")
					return updateComment(request, draftId);
				if (!action && request.method === "DELETE")
					return deleteComment(draftId);
				return emptyResponse(404);
			}
			if (request.method === "GET" && url.pathname === "/api/settings/models") {
				const agents = url.searchParams.getAll("agent");
				const agent = agents.length === 1 ? agents[0] : undefined;
				if (agent !== "omp" && agent !== "claude")
					return jsonResponse({ error: "Invalid agent" }, 400);

				if (agent === "omp") {
					try {
						const models = await discoverOmpModels(
							ompModelCatalogConfig(),
							options.ompModelCatalogProcessRunner,
						);
						return jsonResponse({ models, source: "omp" });
					} catch {
						return jsonResponse(
							{ error: "OMP model discovery failed; retry the request." },
							503,
						);
					}
				}

				const catalog = await discoverClaudeModels({
					apiKey: process.env.ANTHROPIC_API_KEY ?? null,
					fetcher: options.claudeModelCatalogFetcher,
				});
				return jsonResponse({
					models: catalog.models,
					source: catalog.source,
					...(catalog.warning ? { warning: catalog.warning } : {}),
				});
			}
			if (request.method === "GET" && url.pathname === "/api/features") {
				return jsonResponse({
					flags: featureFlagViews(await featureFlags()),
				});
			}
			if (request.method === "POST" && url.pathname === "/api/features") {
				const store = options.featureFlagStore;
				if (!store) {
					return jsonResponse({ error: "Feature flags are unavailable" }, 503);
				}
				const parsed = z
					.object({ id: FeatureFlagIdSchema, enabled: z.boolean() })
					.strict()
					.safeParse(await parseBody(request));
				if (!parsed.success) {
					return jsonResponse({ error: parsed.error.message }, 400);
				}
				try {
					const values = await store.set(parsed.data.id, parsed.data.enabled);
					return jsonResponse({ flags: featureFlagViews(values) });
				} catch (error) {
					return jsonResponse({ error: errorMessage(error) }, 500);
				}
			}
			if (
				request.method === "POST" &&
				url.pathname === "/api/importance/contest"
			) {
				return contestImportance(request);
			}
			if (request.method === "GET" && url.pathname === "/api/importance") {
				return jsonResponse(await importanceSnapshot());
			}
			if (
				request.method === "POST" &&
				url.pathname === "/api/importance/observe"
			) {
				return importanceStream(false);
			}
			if (
				request.method === "POST" &&
				url.pathname === "/api/importance/retry"
			) {
				const expectedRevisionKey = url.searchParams.get("revisionKey");
				if (!expectedRevisionKey)
					return jsonResponse({ error: "Missing revisionKey" }, 400);
				return importanceStream(true, expectedRevisionKey);
			}
			if (request.method === "GET" && url.pathname === "/api/one-pager") {
				if (!(await featureFlags())["one-pager"]) {
					return jsonResponse({ error: "Feature disabled" }, 404);
				}
				return jsonResponse(await onePagerSnapshot());
			}
			if (
				request.method === "POST" &&
				(url.pathname === "/api/one-pager/generate" ||
					url.pathname === "/api/one-pager/observe")
			) {
				if (!(await featureFlags())["one-pager"]) {
					return jsonResponse({ error: "Feature disabled" }, 404);
				}
				return onePagerStream(url.pathname === "/api/one-pager/generate");
			}
			if (request.method === "POST" && url.pathname === "/api/analytics") {
				return await analytics.observe(request);
			}
			const dashboardResponse = await handleDashboard(request, url, {
				recorder: options.analytics ?? null,
				currentPr: async () => prIdOf((await currentState()).mr),
			});
			if (dashboardResponse) return dashboardResponse;
			const flowsResponse = await flows.handle(request, url);
			if (flowsResponse) return flowsResponse;
			if (request.method === "GET" && url.pathname === "/api/settings") {
				return settingsSnapshot();
			}
			if (
				request.method === "GET" &&
				url.pathname === "/api/settings/codex-models"
			) {
				return codexModelsSnapshot();
			}
			if (
				request.method === "POST" &&
				url.pathname === "/api/settings/review"
			) {
				return await updateReviewSettings(request);
			}
			if (
				request.method === "GET" &&
				url.pathname === "/api/settings/appearance"
			) {
				return jsonResponse({ colorTheme: settings.appearance.colorTheme });
			}
			if (
				request.method === "POST" &&
				url.pathname === "/api/settings/appearance"
			) {
				return await updateAppearanceSettings(request);
			}
			if (
				request.method === "GET" &&
				url.pathname === "/api/settings/agent-panel"
			) {
				return jsonResponse(settings.agentPanel);
			}
			if (
				request.method === "POST" &&
				url.pathname === "/api/settings/agent-panel"
			) {
				return await updateAgentPanelLayout(request);
			}
			if (url.pathname.startsWith("/api/prompts/")) {
				const suffix = url.pathname.slice("/api/prompts/".length);
				const [rawSlot, action] = suffix.split("/");
				let slot: PromptName | null = null;
				try {
					slot = rawSlot ? parseSlot(decodeURIComponent(rawSlot)) : null;
				} catch {
					slot = null;
				}
				if (!slot) return jsonResponse({ error: "Unknown prompt slot" }, 404);
				if (!action && request.method === "GET") return promptRead(url, slot);
				if (!action && request.method === "POST")
					return promptSave(request, slot);
				if (action === "presets" && request.method === "POST")
					return promptCreatePreset(request, slot);
				if (action === "active" && request.method === "POST")
					return promptSetActive(request, slot);
				if (action === "rollback" && request.method === "POST")
					return promptRollback(request, slot);
				if (action === "reset" && request.method === "POST")
					return promptReset(request, slot);
				return emptyResponse(404);
			}

			if (
				url.pathname === "/api/skills" ||
				url.pathname.startsWith("/api/skills/")
			) {
				const skillStore = options.skillStore;
				if (!skillStore) {
					return jsonResponse({ error: "Skills are unavailable" }, 503);
				}

				if (url.pathname === "/api/skills") {
					if (request.method === "GET") return skillList(skillStore);
					if (request.method === "POST")
						return skillCreate(request, skillStore);
					return emptyResponse(404);
				}

				const segments = url.pathname.slice("/api/skills/".length).split("/");
				if (segments.length > 2) return emptyResponse(404);
				const encodedName = segments[0] ?? "";
				const action = segments[1];
				let name: string;
				try {
					name = decodeURIComponent(encodedName);
				} catch {
					return jsonResponse({ error: "Invalid skill name" }, 400);
				}

				if (!action) {
					if (request.method === "GET") return skillRead(url, name, skillStore);
					if (request.method === "POST")
						return skillSave(request, name, skillStore);
					if (request.method === "DELETE") return skillDelete(name, skillStore);
				}
				if (action === "versions" && request.method === "POST") {
					return skillCreateVersion(request, name, skillStore);
				}
				if (action === "active" && request.method === "POST") {
					return skillActivate(request, name, skillStore);
				}
				return emptyResponse(404);
			}

			if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
				return emptyResponse(404);
			}
			return emptyResponse(404);
		} catch (error) {
			if (
				request.method === "POST" &&
				url.pathname.startsWith("/api/comments/") &&
				url.pathname.endsWith("/send")
			) {
				return commentSseError(errorMessage(error), 500);
			}
			return jsonResponse({ error: errorMessage(error) }, 500);
		}
	};
}

export const createReviewRouter = createReviewRoutes;
export const reviewRoutes = createReviewRoutes;
