import type { CodeMode, DoneItem, Repeats, Review, Share } from "./model";
import {
	codeModeOf,
	type DoneRow,
	fullViews,
	IMPORTANT,
	itemKey,
	LineSet,
	marksByItem,
	type PrEvents,
	type SavedEvent,
	scoresOf,
	standingMarks,
	type ViewRow,
} from "./saved-events";
import { sum } from "./stats";

/** What one review was, for the comparison of the modes. */

/** The end of a diff is not always drawn to the last pixel. */
const END_SHARE = 0.98;

type Time = SavedEvent<"time_spent">;

/** Flows also marks a file when its last step is done. That is no item of its own. */
const isItem = ({ step_id, mode }: DoneRow): boolean =>
	step_id ? mode === "flows" : mode === "layers" || mode === "files";

export function reviewOf(id: string, events: PrEvents): Review {
	const approval = events.pr_approved[0];
	const endedAt = approval?.at ?? lastEvent(events);
	const isBefore = ({ at }: { at: string }) => at <= endedAt;

	const views = fullViews(events).filter(isBefore);
	const firstView = views[0]?.at ?? null;
	const times = events.time_spent.filter(isBefore);
	const marks = marksByItem(events, isBefore);
	const done = standingMarks(marks);
	const itemMarks = [...marks].filter(([, rows]) => rows.every(isItem));
	const items = done.filter(isItem);

	const doneLines = new LineSet(done);
	const openedLines = new LineSet(views);
	const scores = scoresOf(events, endedAt);
	const importantLines = scores
		? scores[4] + scores[5]
		: (approval?.important_lines ?? null);

	/** From the first opened code on. */
	const reviewTimes =
		firstView === null ? [] : times.filter((row) => endOf(row) > firstView);
	const timeOf = (rows: readonly Time[]) =>
		sum(rows.map((row) => activeUntil(row, approval?.at ?? null)));
	const codeMsOf = (mode: CodeMode) =>
		timeOf(
			reviewTimes.filter(
				(row) =>
					codeModeOf(row) === mode &&
					(row.place === "diff" || row.place === "graph"),
			),
		);
	const size =
		approval ?? newest(events.pr_synced.at(-1), events.pr_opened.at(-1));
	const messages = events.chat_message_sent;
	const comments = events.comment_sent;
	const scoredComments = comments.filter(
		({ importance }) => importance !== null,
	);

	return {
		id,
		name: events.pr_opened.at(-1)?.pr_name ?? null,
		endedAt,
		approval: approval ? (approval.source as "app" | "remote") : null,
		wasTakenBack: events.pr_unapproved.length > 0,
		hasOpenedCode: firstView !== null,
		lines: size?.changed_lines ?? null,
		files: size?.changed_files ?? null,
		isOwn: toBool(
			approval?.is_own ??
				events.pr_opened.findLast(({ is_own }) => is_own !== null)?.is_own ??
				null,
		),
		scores,
		importantLines,
		codeMs: {
			layers: codeMsOf("layers"),
			files: codeMsOf("files"),
			flows: codeMsOf("flows"),
			grouped: codeMsOf("grouped"),
		},
		firstMode: views[0] ? codeModeOf(views[0]) : null,
		overviewMs: timeOf(
			times.filter(
				({ place }) => place === "overview" || place === "one-pager",
			),
		),
		modeChanges: events.mode_changed.filter(isBefore).length,
		...(approval?.source === "app" && firstView !== null
			? {
					approvalMs: timeOf(
						reviewTimes.filter(({ place }) => place !== "waiting"),
					),
					clockMs: Date.parse(endedAt) - Date.parse(firstView),
				}
			: { approvalMs: null, clockMs: null }),
		doneLines: doneLines.size,
		openedLines: openedLines.size,
		doneByScore: doneLines.byScore(),
		items: items.map((row) => itemOf(row, times)),
		important:
			importantLines === null
				? null
				: importantOf(events, importantLines, doneLines, openedLines, endedAt),
		doneUnopened: shareOf(
			items.filter(({ was_opened }) => was_opened !== null),
			({ was_opened }) => was_opened === 0,
		),
		doneBeforeEnd: shareOf(
			items.flatMap((row) => scrolledTo(row, times) ?? []),
			(share) => share < END_SHARE,
		),
		openedAgain: shareOf(items, (row) => {
			const key = itemKey(row);
			const first = marks.get(key)?.find(({ is_done }) => is_done)?.at;
			return views.some(
				(view) =>
					itemKey(view) === key && first !== undefined && view.at > first,
			);
		}),
		takenAway: shareOf(itemMarks, ([, rows]) =>
			rows.some(({ is_done }) => !is_done),
		),
		repeats: repeatsOf(views, reviewTimes, approval?.at ?? null),
		chats: new Set(messages.map(({ chat_id }) => chat_id)).size,
		messages: messages.length,
		comments: comments.length,
		importantComments: shareOf(
			scoredComments,
			({ importance }) => (importance ?? 0) >= IMPORTANT,
		),
		commentsInRemote: events.pr_approved.at(-1)?.comments_in_remote ?? null,
		understanding: events.review_rated.at(-1)?.understanding ?? null,
	};
}

const newest = <Row extends { at: string }, Other extends { at: string }>(
	a: Row | undefined,
	b: Other | undefined,
) => (a && b ? (a.at > b.at ? a : b) : (a ?? b));

export function lastEvent(events: PrEvents): string {
	return Object.values(events).reduce((last, rows) => {
		const at = rows.at(-1)?.at ?? "";
		return at > last ? at : last;
	}, "");
}

/** The earliest moment at which this visit can have ended. */
const endOf = ({ at, active_ms }: Time): string =>
	new Date(Date.parse(at) + (active_ms ?? 0)).toISOString();

/** A visit that goes on after `end` has only its first part before it. */
const activeUntil = ({ at, active_ms }: Time, end: string | null): number =>
	end === null
		? (active_ms ?? 0)
		: Math.min(active_ms ?? 0, Math.max(Date.parse(end) - Date.parse(at), 0));

const toBool = (value: number | null): boolean | null =>
	value === null ? null : value === 1;

const shareOf = <Each>(
	all: readonly Each[],
	isPart: (each: Each) => boolean,
): Share => ({ part: all.filter(isPart).length, whole: all.length });

/** The visits to the code of a marked file or step, in the mode of the mark. */
function visitsOf(row: DoneRow, times: readonly Time[]): Time[] {
	return times.filter(
		(time) =>
			time.place === "diff" &&
			time.at <= row.at &&
			(row.step_id
				? time.step_id === row.step_id && time.build_id === row.build_id
				: time.step_id === null && time.file === row.file),
	);
}

function itemOf(row: DoneRow, times: readonly Time[]): DoneItem {
	const visits = visitsOf(row, times);
	return {
		mode: codeModeOf(row) ?? "layers",
		name: row.file ?? "",
		// Open tests share the screen with their step, so the time is about both.
		lines: Math.max(
			row.changed_lines ?? 0,
			row.step_id ? Math.max(0, ...visits.map((v) => v.shown_lines ?? 0)) : 0,
		),
		ms: sum(visits.map((visit) => activeUntil(visit, row.at))),
	};
}

type Opening = "first" | "again" | "look";

/**
 * New commits start again in both modes: a file has other code then, and Flows has new
 * steps.
 */
function repeatsOf(
	allViews: readonly ViewRow[],
	times: readonly Time[],
	end: string | null,
): Repeats {
	const views = allViews.filter(({ opened_by }) => opened_by !== "test");
	const keyOf = (row: ViewRow | Time) =>
		row.step_id ? itemKey(row) : `${itemKey(row)} ${row.head_sha}`;
	const known = new Set<string>();
	const runs = new Set<string | null>();
	const openings = views.map((view) => {
		const key = keyOf(view);
		const isByApp = !runs.has(view.visit_id) || view.opened_by === "start";
		const isLook = view.opened_by === "link" || view.opened_by === "back";
		const opening: Opening =
			!known.has(key) || isByApp ? "first" : isLook ? "look" : "again";
		known.add(key);
		runs.add(view.visit_id);
		return { key, at: view.at, opening };
	});
	const byKey = Map.groupBy(openings, ({ key }) => key);
	const visits = times.flatMap((row, index) => {
		if (row.place !== "diff") return [];
		// A view comes one second after the start of its visit, and a chat splits a visit.
		const next = times[index + 1]?.at;
		const opening = byKey
			.get(keyOf(row))
			?.findLast(({ at }) => next === undefined || at < next)?.opening;
		return [{ opening, ms: activeUntil(row, end) }];
	});
	const countOf = (opening: Opening) =>
		openings.filter((each) => each.opening === opening).length;
	const msOf = (opening: Opening) =>
		sum(visits.filter((each) => each.opening === opening).map(({ ms }) => ms));
	return {
		opens: openings.length,
		again: countOf("again"),
		looks: countOf("look"),
		ms: sum(visits.map(({ ms }) => ms)),
		againMs: msOf("again"),
		looksMs: msOf("look"),
	};
}

/** How far down the code was seen. Null when it is not known. */
function scrolledTo(row: DoneRow, times: readonly Time[]): number | null {
	const shares = visitsOf(row, times).flatMap(
		({ scroll_share }) => scroll_share ?? [],
	);
	return shares.length > 0 ? Math.max(...shares) : null;
}

/** New commits move lines, so a count of lines can be more than the pull request has. */
function importantOf(
	events: PrEvents,
	total: number,
	done: LineSet,
	opened: LineSet,
	endedAt: string,
): Review["important"] {
	const previews = new LineSet(
		events.section_viewed.filter(
			({ at, view_action }) => at <= endedAt && view_action !== "full",
		),
	);
	const neverOpened = Math.max(total - opened.importantWithout(), 0);
	const layers = Map.groupBy(
		events.layer_marked_done.filter(({ at }) => at <= endedAt),
		({ layer_id }) => layer_id,
	);
	return {
		done: Math.min(done.importantWithout(), total),
		neverOpened,
		onlyPreview: Math.min(previews.importantWithout(opened), neverOpened),
		swept: Math.min(
			sum(
				[...layers.values()].map((rows) => {
					const last = rows.at(-1);
					return last?.is_done ? (last.important_lines_swept ?? 0) : 0;
				}),
			),
			total,
		),
	};
}
