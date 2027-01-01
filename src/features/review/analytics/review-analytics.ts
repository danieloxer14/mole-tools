import type { HostDiscussion, MrApprovalState } from "../../../ports/git-host";
import { APP_VERSION } from "../../../shared/app-version";
import type { ParsedFileDiff } from "../../../shared/diff-parse";
import { importanceRevisionKey } from "../../../shared/importance-revision-key";
import type { ChatTag } from "../chat-tags";
import type { ShownFlows } from "../flows/route";
import type { FlowsContent } from "../flows/schema";
import type { ImportanceFile } from "../importance";
import { importanceProgress } from "../importance-progress";
import type { ChatMeta, Draft, ReviewState } from "../state";
import type { ChatEntry } from "../store";
import {
	EVENTS,
	type EventFields,
	type EventName,
	type FlowsView,
	type Mode,
} from "./events";
import { DiffFacts, type LayerFile, wasShownIn } from "./facts";
import { type Observation, ObservationsSchema } from "./observations";
import type { Recorder } from "./recorder";
import type { PastEvents } from "./store";

export interface ReviewAnalyticsOptions {
	/** Null when this server records nothing. */
	recorder: Recorder | null;
	readState: () => Promise<ReviewState>;
	/** The diff of the review at its revision, with every file. */
	finalDiff: () => readonly ParsedFileDiff[];
	isIgnored: (path: string) => boolean;
	readFlows: () => Promise<ShownFlows | null>;
	/** The user who wrote the PR. */
	author: () => string | undefined;
	/** The old head, when this run started with a sync. */
	syncedFrom: string | null;
}

interface Run {
	/** From `Date.now()`. */
	startedAt: number;
	status: "ready" | "failed" | "stopped";
	agent: { agent: string | null; model: string | null } | null;
	isFirst: boolean;
}

/** To call at the end of the answer. */
export type EndMessage = (
	status: "complete" | "stopped" | "failed",
	hasText: boolean,
) => void;

/** What the page shows. Flows keeps its view while another mode is open. */
interface View {
	mode: Mode | null;
	flowsView: FlowsView | null;
}

interface Where extends Partial<View> {
	at?: string;
	id?: string;
	headSha?: string;
}

const SHA_LENGTH = 12;
const now = () => new Date().toISOString();

/** The same number in another repo or on another host is another PR. */
export const prIdOf = ({
	host,
	projectPath,
	iid,
	provider,
}: ReviewState["mr"]): string =>
	`${host}/${projectPath}`.toLowerCase() +
	(provider === "github" ? "#" : "!") +
	iid;

/**
 * Turns what happens in one review into events. Only this file knows when an event is one.
 * No method waits or throws, and nothing happens while the feature is off.
 */
export class ReviewAnalytics {
	private readonly visitId = crypto.randomUUID();
	private view: View = { mode: null, flowsView: null };
	private scores: { key: string; files: readonly ImportanceFile[] } | null =
		null;
	private known: { key: string; facts: DiffFacts } | null = null;
	private flows: ShownFlows | null = null;
	/** An approval that the host did not confirm yet. */
	private approval: { at: string; isWaiting: boolean } | null = null;
	private isApproved = false;
	private lastApproval: MrApprovalState | null = null;
	private isOutOfDate = false;

	constructor(private readonly options: ReviewAnalyticsOptions) {}

	// The page.

	/** `POST /api/analytics`. */
	async observe(request: Request): Promise<Response> {
		const { recorder } = this.options;
		if (!recorder || !(await recorder.isEnabled()))
			return Response.json({ error: "Feature disabled" }, { status: 404 });
		const body = ObservationsSchema.safeParse(
			await request.json().catch(() => null),
		);
		if (!body.success)
			return Response.json({ error: "Invalid observations" }, { status: 400 });
		const { mode, flows_view, hasFocus, observations } = body.data;
		if (hasFocus || this.view.mode === null)
			this.view = { mode, flowsView: flows_view };
		recorder.later(async () => {
			const state = await this.options.readState();
			// The user can turn the feature on during a review.
			this.addOpened(state);
			for (const observation of observations)
				await this.addObservation(state, observation);
		});
		return new Response(null, { status: 204 });
	}

	/** `hasChanged` says if a chat about the one pager wrote in it. */
	onePagerChatted(
		state: ReviewState,
		run: Omit<Run, "status" | "isFirst">,
		hasChanged: () => Promise<boolean>,
	): void {
		const duration_ms = Date.now() - run.startedAt;
		this.options.recorder?.later(async () => {
			if (!(await hasChanged())) return;
			this.onePagerGenerated(
				state,
				{
					...run,
					startedAt: Date.now() - duration_ms,
					status: "ready",
					isFirst: false,
				},
				true,
			);
		});
	}

	private async addObservation(
		state: ReviewState,
		observation: Observation,
	): Promise<void> {
		const { id, at, mode, flows_view: flowsView, headSha } = observation;
		const where = { id, at, mode, flowsView, headSha };
		// A page from before a sync shows other code.
		const facts =
			headSha === state.revision.headSha ? this.factsOf(state) : null;
		switch (observation.event) {
			case "diff_viewed": {
				const { file } = observation;
				const code = facts?.file(file) ?? { file, ...UNKNOWN_CODE };
				return this.add("diff_viewed", state, where, () => code);
			}
			case "section_viewed": {
				const { build_id, step_id, group_id, flow_id } = observation;
				const { view_action, opened_by, hover_count, hover_ms } = observation;
				const code = await this.stepCode(state, build_id, step_id);
				return this.add("section_viewed", state, where, () => ({
					...code,
					build_id,
					step_id,
					group_id,
					flow_id,
					view_action,
					opened_by,
					hover_count,
					hover_ms,
				}));
			}
			case "time_spent": {
				const { place, active_ms, file, scroll_share } = observation;
				const { build_id, step_ids, group_id, flow_id } = observation;
				const steps =
					build_id === null
						? []
						: await Promise.all(
								step_ids.map((stepId) =>
									this.stepCode(state, build_id, stepId),
								),
							);
				const shown = file === null ? steps : [facts?.file(file)];
				const sizes = shown.map((code) => code?.changed_lines ?? null);
				return this.add("time_spent", state, where, () => ({
					place,
					active_ms,
					file: file ?? steps[0]?.file ?? null,
					build_id,
					step_id: step_ids[0] ?? null,
					group_id,
					flow_id,
					shown_lines:
						sizes.length === 0 || sizes.includes(null)
							? null
							: sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0),
					scroll_share,
				}));
			}
			default: {
				const {
					event,
					id: _,
					at: _at,
					mode: _mode,
					flows_view: _view,
					headSha: _sha,
					...own
				} = observation;
				this.add(event, state, where, () => own as EventFields<typeof event>);
			}
		}
	}

	private async stepCode(state: ReviewState, buildId: string, stepId: string) {
		const find = () =>
			this.flows?.buildId === buildId
				? this.flows.steps.find(({ id }) => id === stepId)
				: undefined;
		// The lines of a step never change in one build.
		if (!find()) this.flows = await this.options.readFlows();
		const step = find();
		return step && this.flows
			? this.flowFacts(state, this.flows).step(step)
			: { ...UNKNOWN_CODE, file: null, files: null, is_test: null };
	}

	// The PR.

	/** Each time that the page gets the state. Only the first one of a run counts. */
	opened(
		state: ReviewState,
		approval: MrApprovalState | null,
		discussions: readonly HostDiscussion[],
	): void {
		// It can find an approval from after the last run.
		this.approvalRead(state, approval, discussions);
		this.addOpened(state);
	}

	private addOpened(state: ReviewState): void {
		const { syncedFrom } = this.options;
		const facts = this.factsOf(state);
		const isNew = (past: PastEvents) =>
			!past.hasEvent(EVENTS.pr_opened.table, this.visitId);
		if (syncedFrom !== null)
			this.add("pr_synced", state, { id: `${this.visitId}-sync` }, (past) =>
				isNew(past)
					? {
							old_head_sha: syncedFrom.slice(0, SHA_LENGTH),
							...sizeOf(facts),
							files_lost_done: 0,
						}
					: null,
			);
		this.add("pr_opened", state, { id: this.visitId }, (past) =>
			isNew(past)
				? {
						pr_name: state.mr.title,
						...facts.size(),
						is_own: this.isOwn(this.lastApproval),
						is_approved: this.lastApproval?.approved ?? null,
					}
				: null,
		);
	}

	synced(before: ReviewState, after: ReviewState): void {
		this.isOutOfDate = false;
		const facts = this.factsOf(after);
		this.add("pr_synced", after, {}, () => ({
			old_head_sha: before.revision.headSha.slice(0, SHA_LENGTH),
			...sizeOf(facts),
			files_lost_done: before.viewedFiles.filter(
				(path) => !after.viewedFiles.includes(path),
			).length,
		}));
	}

	freshnessRead(isOutOfDate: boolean): void {
		this.isOutOfDate = isOutOfDate;
	}

	approvalSent(): void {
		this.approval = { at: now(), isWaiting: true };
	}

	/** The host can have it, also when its answer is an error. The next read says so. */
	approvalFailed(): void {
		if (this.approval) this.approval.isWaiting = false;
	}

	approved(
		state: ReviewState,
		approval: MrApprovalState,
		discussions: readonly HostDiscussion[],
	): void {
		this.addApproval(state, approval, discussions, "app");
	}

	unapproved(state: ReviewState): void {
		this.approval = null;
		this.isApproved = false;
		this.add("pr_unapproved", state, {}, () => ({}));
	}

	/** Each time that the host says who approved. */
	approvalRead(
		state: ReviewState,
		approval: MrApprovalState | null,
		discussions: readonly HostDiscussion[],
	): void {
		if (!approval || this.approval?.isWaiting) return;
		this.lastApproval = approval;
		if (!approval.approved) {
			this.isApproved = false;
			this.approval = null;
		}
		// The page asks often, and only a new approval is an event.
		if (!approval.approved || this.isApproved) return;
		this.addApproval(
			state,
			approval,
			discussions,
			this.approval ? "app" : "remote",
			// The `pr_opened` of the same read knows the new approval already.
			(past, at) => past.wasApproved(prIdOf(state.mr), at) === false,
		);
	}

	private addApproval(
		state: ReviewState,
		approval: MrApprovalState,
		discussions: readonly HostDiscussion[],
		source: "app" | "remote",
		isNew: (past: PastEvents, at: string) => boolean = () => true,
	): void {
		const facts = this.factsOf(state);
		const at = this.approval?.at ?? now();
		this.approval = null;
		this.isApproved = true;
		const wasOutOfDate = this.isOutOfDate;
		const { view } = this;
		this.options.recorder?.later(async () => {
			const flows = await this.options.readFlows();
			this.add(
				"pr_approved",
				state,
				{ at, ...(source === "app" ? view : { mode: null }) },
				(past) =>
					isNew(past, at)
						? {
								source,
								...sizeOf(facts),
								...this.progressOf(state, facts, flows, past),
								...commentsOf(state, discussions, approval.currentUser),
								chats_used: state.chats.filter(({ title }) => title !== "")
									.length,
								was_out_of_date: wasOutOfDate,
								is_own: this.isOwn(approval),
							}
						: null,
			);
		});
	}

	private progressOf(
		state: ReviewState,
		facts: DiffFacts,
		flows: ShownFlows | null,
		past: PastEvents,
	) {
		const files = facts
			.files()
			.filter((file) => state.viewedFiles.includes(file));
		const isCurrent =
			flows !== null &&
			importanceRevisionKey(flows.revision) ===
				importanceRevisionKey(state.revision);
		const doneSteps = isCurrent
			? flows.steps.filter(({ id }) => flows.viewed[id] !== undefined)
			: [];
		const done = [
			...files.flatMap((file) => facts.file(file).ranges),
			...doneSteps.flatMap((step) => facts.step(step).ranges),
		];
		const progress = importanceProgress(
			facts.linesByScore(files),
			facts.linesByScore(),
		);
		return {
			files_done: files.length,
			layers_total: state.layers.length,
			layers_done: state.layers.filter(({ done, stale }) => done && !stale)
				.length,
			flows_total: flows?.flows.length ?? null,
			flows_done:
				flows?.flows.filter(({ stops }) =>
					stops.every(({ step }) => flows.viewed[step] !== undefined),
				).length ?? null,
			importance_progress: facts.scores === null ? null : progress.value,
			...facts.important(past.openedCode(prIdOf(state.mr)).ranges, done),
		};
	}

	private isOwn(approval: MrApprovalState | null): boolean | null {
		const author = this.options.author();
		return author && approval?.currentUser
			? isSameUser(author, approval.currentUser)
			: null;
	}

	// What the agents make.

	/** From here on, events have these scores. Those that waited for them get them now. */
	scoresReady(
		state: ReviewState,
		files: readonly ImportanceFile[],
		isChanged = true,
	): void {
		const key = importanceRevisionKey(state.revision);
		if (!isChanged && this.scores?.key === key) return;
		this.scores = { key, files };
		const facts = this.factsOf(state);
		const headSha = state.revision.headSha.slice(0, SHA_LENGTH);
		this.options.recorder?.change((store) =>
			store.addScores(prIdOf(state.mr), headSha, facts),
		);
	}

	layersGenerated(state: ReviewState, run: Run): void {
		const facts = this.factsOf(state);
		const isReady = run.status === "ready";
		const about = runFields(run);
		this.add("layers_generated", state, { mode: null }, () => ({
			...about,
			layer_count: isReady ? state.layers.length : null,
			files_in_no_layer: isReady
				? facts
						.files()
						.filter(
							(file) => !state.layers.some(({ files }) => files.includes(file)),
						).length
				: null,
		}));
	}

	importanceGenerated(state: ReviewState, run: Run): void {
		const facts = this.factsOf(state);
		const about = runFields(run);
		this.add("importance_generated", state, { mode: null }, () => {
			const lines = run.status === "ready" ? facts.linesByScore() : null;
			return {
				...about,
				lines_skip: lines?.[1] ?? null,
				lines_low: lines?.[2] ?? null,
				lines_moderate: lines?.[3] ?? null,
				lines_high: lines?.[4] ?? null,
				lines_critical: lines?.[5] ?? null,
				lines_unscored: lines?.[0] ?? null,
			};
		});
	}

	flowsGenerated(
		state: ReviewState,
		run: Run,
		content: Pick<FlowsContent, "steps" | "flows" | "leftOutFlows"> | null,
	): void {
		const about = runFields(run);
		this.add("flows_generated", state, { mode: null }, () => {
			const inFlow = new Set(
				content?.flows.flatMap(({ stops }) => stops.map(({ step }) => step)),
			);
			return {
				...about,
				flow_count: content?.flows.length ?? null,
				stop_count:
					content?.flows.reduce((sum, { stops }) => sum + stops.length, 0) ??
					null,
				step_count: content?.steps.length ?? null,
				steps_in_no_flow:
					content?.steps.filter(({ id }) => !inFlow.has(id)).length ?? null,
				left_out_flows: content?.leftOutFlows.length ?? null,
			};
		});
	}

	onePagerGenerated(state: ReviewState, run: Run, isEdit: boolean): void {
		const about = runFields(run);
		this.add("one_pager_generated", state, { mode: null }, () => ({
			...about,
			is_edit: isEdit,
			is_regenerated: !isEdit && !run.isFirst,
		}));
	}

	// Marks.

	/** The viewed files before and after a press of the user. */
	filesMarked(
		state: ReviewState,
		before: readonly string[],
		after: readonly string[],
		mode: Mode | null = this.view.mode,
	): void {
		const facts = this.factsOf(state);
		const wasShown = shownBefore(state);
		const mark = (file: string, is_done: boolean) => {
			const code = facts.file(file);
			this.add("file_marked_done", state, { mode }, (past) => ({
				is_done,
				...code,
				was_opened: wasShown(past)({ files: [file], ranges: code.ranges }),
			}));
		};
		for (const file of after) if (!before.includes(file)) mark(file, true);
		for (const file of before) if (!after.includes(file)) mark(file, false);
	}

	stepsMarked(
		state: ReviewState,
		flows: ShownFlows,
		before: Readonly<Record<string, string>>,
	): void {
		const facts = this.flowFacts(state, flows);
		const wasShown = shownBefore(state);
		for (const step of flows.steps) {
			const is_done = flows.viewed[step.id] !== undefined;
			if (is_done === (before[step.id] !== undefined)) continue;
			const code = facts.step(step);
			this.add(
				"section_marked_done",
				state,
				{ mode: "flows", headSha: flows.revision.headSha },
				(past) => ({
					is_done,
					...code,
					build_id: flows.buildId,
					step_id: step.id,
					was_opened: wasShown(past)(code),
				}),
			);
		}
	}

	layersMarked(before: ReviewState, after: ReviewState): void {
		const facts = this.factsOf(after);
		for (const layer of after.layers) {
			const old = before.layers.find(({ id }) => id === layer.id);
			if (!old || old.done === layer.done) continue;
			this.add("layer_marked_done", after, {}, (past) => {
				const opened = past.openedCode(prIdOf(after.mr)).files;
				const files = facts
					.files()
					.filter((file) => layer.files.includes(file));
				const states = files.map((file): LayerFile => {
					const isDone = after.viewedFiles.includes(file);
					return [
						file,
						isDone ? "done" : opened.has(file) ? "opened" : "swept",
						0,
						null,
					];
				});
				return {
					is_done: layer.done,
					layer_id: layer.id,
					layer_name: layer.title,
					files_total: files.length,
					files_done: states.filter(([, state]) => state === "done").length,
					...facts.layer(states),
				};
			});
		}
	}

	// Chats.

	chatCreated(
		state: ReviewState,
		chat: ChatMeta,
		origin: "button" | "explain" | "auto",
	): void {
		this.add("chat_created", state, {}, () => ({ ...chatOf(chat), origin }));
	}

	/** `past` is the transcript before this message. Gives the function for the end. */
	messageSent(
		state: ReviewState,
		chat: ChatMeta,
		past: readonly ChatEntry[],
		tags: readonly ChatTag[],
	): EndMessage {
		const startedAt = Date.now();
		const { view } = this;
		const { user, agent } = countTurns(past);
		const about = { ...chatOf(chat), user_messages: user + 1 };
		this.add("chat_message_sent", state, view, () => ({
			...about,
			agent_messages: agent,
			tagged_files: [
				...new Set(tags.flatMap((tag) => ("path" in tag ? [tag.path] : []))),
			],
			tagged_ranges: tags.filter((tag) => "path" in tag && "startLine" in tag)
				.length,
		}));
		return (status, hasText) => {
			const duration_ms = Date.now() - startedAt;
			this.add("chat_message_received", state, view, () => ({
				...about,
				agent_messages: agent + (hasText ? 1 : 0),
				status,
				duration_ms,
			}));
		};
	}

	// Comments.

	commentOpened(state: ReviewState, draft: Draft): void {
		this.add("comment_opened", state, {}, () => placeOf(draft));
	}

	/** Gives the function to call at the end of the run. */
	commentFromChatStarted(
		state: ReviewState,
		draft: Draft,
		chatId: string,
	): (status: "ok" | "failed" | "stopped", length: number | null) => void {
		const startedAt = Date.now();
		const { view } = this;
		const about = { ...placeOf(draft), chat_id: chatId };
		this.add("comment_from_chat_started", state, view, () => about);
		return (status, comment_length) => {
			const duration_ms = Date.now() - startedAt;
			this.add("comment_from_chat_ended", state, view, () => ({
				...about,
				status,
				duration_ms,
				comment_length,
			}));
		};
	}

	commentSent(state: ReviewState, draft: Draft): void {
		const facts = this.factsOf(state);
		const place = placeOf(draft);
		this.add("comment_sent", state, {}, () => ({
			...place,
			comment_length: draft.body.length,
			importance: facts.scoreOf(
				place.file,
				place.side,
				place.start_line,
				place.end_line,
			),
		}));
	}

	private factsOf({ revision }: ReviewState): DiffFacts {
		const key = importanceRevisionKey(revision);
		const diff = this.options.finalDiff();
		const scores = this.scores?.key === key ? this.scores.files : null;
		if (
			this.known?.key !== key ||
			this.known.facts.diff !== diff ||
			this.known.facts.scores !== scores
		)
			this.known = {
				key,
				facts: new DiffFacts(diff, this.options.isIgnored, scores),
			};
		return this.known.facts;
	}

	/** Out of date flows show the code of their own revision. */
	private flowFacts(
		state: ReviewState,
		{ revision, diff }: ShownFlows,
	): DiffFacts {
		return importanceRevisionKey(revision) ===
			importanceRevisionKey(state.revision)
			? this.factsOf(state)
			: new DiffFacts(diff, this.options.isIgnored, null);
	}

	private add<Name extends EventName>(
		event: Name,
		{ mr, revision }: ReviewState,
		where: Where,
		fields: (past: PastEvents) => EventFields<Name> | null,
	): void {
		const { mode, flowsView } = { ...this.view, ...where };
		const common = {
			event,
			event_id: where.id ?? crypto.randomUUID(),
			at: where.at ?? now(),
			pr_id: prIdOf(mr),
			mode,
			flows_view: mode === "flows" ? flowsView : null,
			visit_id: this.visitId,
			head_sha: (where.headSha ?? revision.headSha).slice(0, SHA_LENGTH),
			app_version: APP_VERSION,
		};
		this.options.recorder?.add((past) => {
			const own = fields(past);
			return own && { ...own, ...common };
		});
	}
}

/** The page shows another revision, or a build that is gone. */
const UNKNOWN_CODE = { changed_lines: null, importance: null, ranges: null };

/** One press can mark hundreds of steps, and all of them need the same views. */
function shownBefore({ mr }: ReviewState) {
	let wasShown: ReturnType<typeof wasShownIn> | null = null;
	return (past: PastEvents) => {
		wasShown ??= wasShownIn(past.openedCode(prIdOf(mr)));
		return wasShown;
	};
}

const sizeOf = (facts: DiffFacts) => {
	const { changed_lines, changed_files } = facts.size();
	return { changed_lines, changed_files };
};

const runFields = ({ status, startedAt, agent, isFirst }: Run) => ({
	status,
	duration_ms: Date.now() - startedAt,
	agent: agent?.agent ?? null,
	model: agent?.model ?? null,
	is_first: isFirst,
});

const isSameUser = (a: string, b: string): boolean =>
	a.toLowerCase() === b.toLowerCase();

/** What the user wrote, here and on the host. */
function commentsOf(
	{ drafts }: ReviewState,
	discussions: readonly HostDiscussion[],
	user: string | null,
) {
	const sent = new Set(
		drafts.flatMap(({ status, postedDiscussionId }) =>
			status === "posted" ? [postedDiscussionId] : [],
		),
	);
	return {
		comments_sent: drafts.filter(({ status }) => status === "posted").length,
		comments_in_remote:
			user === null
				? null
				: discussions
						.flatMap(({ id, notes }) => (sent.has(id) ? notes.slice(1) : notes))
						.filter(({ author, system }) => !system && isSameUser(author, user))
						.length,
	};
}

const chatOf = ({ id, kind }: ChatMeta) => ({ chat_id: id, chat_kind: kind });

/** An answer can have many entries, because each tool call splits it. */
function countTurns(entries: readonly ChatEntry[]) {
	const isUser = ({ role }: ChatEntry) => role === "user";
	return {
		user: entries.filter(isUser).length,
		agent: entries.filter(
			(entry, index) =>
				!isUser(entry) && (index === 0 || isUser(entries[index - 1] ?? entry)),
		).length,
	};
}

/** A block of rendered Markdown has no side, and shows the new file. */
const placeOf = ({ id, filePath, selection }: Draft) => ({
	draft_id: id,
	file: filePath,
	side: "side" in selection ? selection.side : ("new" as const),
	start_line: selection.startLine,
	end_line: selection.endLine,
});
