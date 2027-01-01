import { type General, type Review, type Runs, SCORES } from "./model";
import {
	fullViews,
	isIn,
	LineSet,
	marksByItem,
	noLines,
	type PrEvents,
	type Range,
	type SavedEvent,
	scoresOf,
	standingMarks,
} from "./saved-events";
import { sum } from "./stats";

/** The numbers of the general part: only what happened in the range. */

export interface PrHistory {
	events: PrEvents;
	review: Review;
}

const noRuns = (): Runs => ({ durations: [], failed: 0, stopped: 0 });

export function generalOf(prs: readonly PrHistory[], range: Range): General {
	const general: General = {
		reviewed: 0,
		approved: 0,
		approvedInRemote: 0,
		doneLines: 0,
		openedLines: 0,
		doneFiles: 0,
		openedFiles: 0,
		doneByScore: noLines(),
		allByScore: noLines(),
		prsWithoutScores: 0,
		fileMs: { layers: [], files: [], both: [] },
		overviewMs: [],
		onePagerMs: [],
		reviewMs: [],
		chatMs: 0,
		waitingMs: 0,
		comments: { sent: 0, opened: 0, fromChat: 0 },
		chats: 0,
		messages: 0,
		answers: 0,
		runs: {
			layers: noRuns(),
			importance: noRuns(),
			flows: noRuns(),
			onePager: noRuns(),
		},
		remote: { opened: 0, approved: 0, comments: 0 },
		tools: {
			taggedLines: 0,
			taggedFiles: 0,
			onePagersMade: 0,
			onePagersEdited: 0,
			panelOpened: 0,
			panelDocked: 0,
			panelFloated: 0,
		},
	};
	for (const pr of prs) addPr(general, pr, range);
	return general;
}

function addPr(
	general: General,
	{ events, review }: PrHistory,
	range: Range,
): void {
	const inRange = <Row extends { at: string }>(rows: readonly Row[]) =>
		rows.filter(({ at }) => isIn(range, at));
	addMarks(general, events, range);
	addApproval(general, events, review, range);
	addTime(general, inRange(events.time_spent));

	const sent = inRange(events.comment_sent);
	const written = new Set(
		events.comment_from_chat_ended
			.filter(({ status }) => status === "ok")
			.map(({ draft_id }) => draft_id),
	);
	general.comments.sent += sent.length;
	general.comments.opened += inRange(events.comment_opened).length;
	general.comments.fromChat += sent.filter(({ draft_id }) =>
		written.has(draft_id),
	).length;

	const messages = inRange(events.chat_message_sent);
	general.chats += new Set(messages.map(({ chat_id }) => chat_id)).size;
	general.messages += messages.length;
	general.answers += inRange(events.chat_message_received).filter(
		({ status }) => status === "complete",
	).length;

	const { runs, tools } = general;
	addRuns(runs.layers, inRange(events.layers_generated));
	addRuns(runs.importance, inRange(events.importance_generated));
	addRuns(runs.flows, inRange(events.flows_generated));
	const onePagers = inRange(events.one_pager_generated);
	const made = onePagers.filter(({ is_edit }) => !is_edit);
	addRuns(runs.onePager, made);

	tools.taggedLines += inRange(events.line_tagged).length;
	tools.taggedFiles += inRange(events.file_tagged).length;
	tools.onePagersMade += made.filter(({ status }) => status === "ready").length;
	tools.onePagersEdited += onePagers.length - made.length;
	tools.panelOpened += inRange(events.chat_toggled).filter(
		({ is_open }) => is_open,
	).length;
	for (const { is_docked } of inRange(events.chat_mode_changed))
		if (is_docked) tools.panelDocked++;
		else tools.panelFloated++;
}

/** A mark that was set in the range, and not taken away before its end. */
function addMarks(general: General, events: PrEvents, range: Range): void {
	const views = fullViews(events).filter(({ at }) => isIn(range, at));
	const done = standingMarks(
		marksByItem(events, ({ at }) => range.to === null || at < range.to),
	).filter(({ at }) => isIn(range, at));
	if (views.length === 0 && done.length === 0) return;
	if (done.length > 0) general.reviewed++;

	const lines = new LineSet(done);
	general.doneLines += lines.size;
	general.openedLines += new LineSet(views).size;
	general.doneFiles += done.filter(({ step_id }) => !step_id).length;
	general.openedFiles += new Set(
		views.flatMap(({ file, files }): string[] =>
			files ? JSON.parse(files) : file ? [file] : [],
		),
	).size;

	const all = scoresOf(events, range.to);
	if (!all) {
		general.prsWithoutScores++;
		return;
	}
	const counts = lines.byScore();
	for (const score of SCORES) {
		general.allByScore[score] += all[score];
		// New commits move lines, and then one line can have two numbers.
		general.doneByScore[score] += Math.min(counts[score], all[score]);
	}
}

/** The approval counts at the end of the review, and only when it still stands. */
function addApproval(
	general: General,
	events: PrEvents,
	review: Review,
	range: Range,
): void {
	if (events.pr_opened_in_remote.some(({ at }) => isIn(range, at)))
		general.remote.opened++;
	if (review.approval === null || !isIn(range, review.endedAt)) return;
	general.remote.comments += review.commentsInRemote ?? 0;
	const last = events.pr_approved.at(-1);
	const takenBack = events.pr_unapproved.at(-1);
	if (!last || (takenBack && takenBack.at > last.at)) return;
	general.approved++;
	if (last.source === "remote") {
		general.approvedInRemote++;
		general.remote.approved++;
	}
}

function addTime(
	general: General,
	rows: readonly SavedEvent<"time_spent">[],
): void {
	const totalOf = (place: string) =>
		sum(
			rows
				.filter((row) => row.place === place)
				.map(({ active_ms }) => active_ms ?? 0),
		);
	const push = (values: number[], ms: number) => {
		if (ms > 0) values.push(ms);
	};
	const waiting = totalOf("waiting");
	general.chatMs += totalOf("chat");
	general.waitingMs += waiting;
	push(general.overviewMs, totalOf("overview"));
	push(general.onePagerMs, totalOf("one-pager"));
	push(
		general.reviewMs,
		sum(rows.map(({ active_ms }) => active_ms ?? 0)) - waiting,
	);

	const files = new Map<string, { layers: number; files: number }>();
	for (const { place, mode, file, active_ms } of rows) {
		if (place !== "diff" || file === null) continue;
		if (mode !== "layers" && mode !== "files") continue;
		const own = files.get(file) ?? { layers: 0, files: 0 };
		own[mode] += active_ms ?? 0;
		files.set(file, own);
	}
	for (const own of files.values()) {
		push(general.fileMs.layers, own.layers);
		push(general.fileMs.files, own.files);
		push(general.fileMs.both, own.layers + own.files);
	}
}

function addRuns(
	runs: Runs,
	rows: readonly Pick<
		SavedEvent<"layers_generated">,
		"status" | "duration_ms"
	>[],
): void {
	for (const { status, duration_ms } of rows)
		if (status === "ready") runs.durations.push(duration_ms ?? 0);
		else if (status === "failed") runs.failed++;
		else runs.stopped++;
}
