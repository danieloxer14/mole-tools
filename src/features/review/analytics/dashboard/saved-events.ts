import type { COMMON_FIELDS, EVENTS, EventName, Mode, Place } from "../events";
import type { CodeRange } from "../facts";
import type { CodeMode, LinesByScore } from "./model";

/** The saved events of one pull request, and the questions that all numbers ask. */

type Column<Type> = (Type extends "text" | "json" ? string : number) | null;
type Columns<Fields> = {
	-readonly [Name in keyof Fields]: Column<Fields[Name]>;
};

/** A row as SQLite gives it: a bool is 0 or 1, and JSON is text. */
export type SavedEvent<Name extends EventName> = Columns<
	(typeof EVENTS)[Name]["fields"]
> &
	Omit<Columns<typeof COMMON_FIELDS>, "at" | "event_id" | "mode"> & {
		at: string;
		event_id: string;
		mode: Mode | null;
	};

/** All events of one pull request, in the order of time. */
export type PrEvents = { [Name in EventName]: SavedEvent<Name>[] };

export type TimeRow = SavedEvent<"time_spent"> & { place: Place };
export type DoneRow = SavedEvent<"file_marked_done"> &
	Partial<SavedEvent<"section_marked_done">>;
export type ViewRow = SavedEvent<"diff_viewed"> &
	Partial<SavedEvent<"section_viewed">>;

/** Null outside of Code and Flows. An event from before the two views has no view. */
export function codeModeOf({
	mode,
	flows_view,
}: Pick<TimeRow, "mode" | "flows_view">): CodeMode | null {
	if (mode === "flows") return flows_view === "grouped" ? "grouped" : "flows";
	return mode === "layers" || mode === "files" ? mode : null;
}

/** From `from` until just before `to`. Null means no limit. */
export interface Range {
	from: string | null;
	to: string | null;
}
export const isIn = ({ from, to }: Range, at: string): boolean =>
	(from === null || at >= from) && (to === null || at < to);

const byTime = <Row extends { at: string }>(rows: Row[]): Row[] =>
	rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

/** The code that was shown. A preview is not in it. */
export const fullViews = (events: PrEvents): ViewRow[] =>
	byTime<ViewRow>([
		...events.diff_viewed,
		...events.section_viewed.filter(
			({ view_action }) => view_action === "full",
		),
	]);

/** What a mark or a view is about. */
export const itemKey = ({
	file,
	build_id,
	step_id,
}: Pick<DoneRow, "file" | "build_id" | "step_id">): string =>
	step_id ? `${build_id} ${step_id}` : `file ${file}`;

/** The marks of each file and each step. The last mark of one decides. */
export function marksByItem(
	events: PrEvents,
	isCounted: (row: DoneRow) => boolean,
): Map<string, DoneRow[]> {
	return Map.groupBy(
		byTime<DoneRow>([
			...events.file_marked_done,
			...events.section_marked_done,
		]).filter(isCounted),
		itemKey,
	);
}

/** The last mark of each item that is done. */
export const standingMarks = (
	marks: ReadonlyMap<string, readonly DoneRow[]>,
): DoneRow[] =>
	[...marks.values()].flatMap((rows) => {
		const last = rows.at(-1);
		return last?.is_done ? [last] : [];
	});

/**
 * Different lines of one pull request. A line is a file, a side and a number, so the same
 * line counts one time, also when two modes have it.
 */
export class LineSet {
	private readonly files = new Map<string, Map<number, number>>();

	constructor(rows: readonly { ranges: string | null }[]) {
		for (const { ranges } of rows) {
			if (ranges === null) continue;
			for (const range of JSON.parse(ranges) as CodeRange[]) this.add(range);
		}
	}

	private add([file, side, first, last, score]: CodeRange): void {
		const key = `${side} ${file}`;
		let lines = this.files.get(key);
		if (!lines) {
			lines = new Map();
			this.files.set(key, lines);
		}
		for (let line = first; line <= last; line++)
			lines.set(line, Math.max(lines.get(line) ?? 0, score ?? 0));
	}

	/** At 0 are the lines with no score. */
	byScore(): LinesByScore {
		const counts = noLines();
		for (const lines of this.files.values())
			for (const score of lines.values()) counts[score as keyof LinesByScore]++;
		return counts;
	}

	get size(): number {
		let size = 0;
		for (const lines of this.files.values()) size += lines.size;
		return size;
	}

	/** High and Critical lines that `other` does not have. */
	importantWithout(other?: LineSet): number {
		let count = 0;
		for (const [key, lines] of this.files) {
			const known = other?.files.get(key);
			for (const [line, score] of lines)
				if (score >= IMPORTANT && !known?.has(line)) count++;
		}
		return count;
	}
}

/** High and Critical, as in the tab "Other important changes". */
export const IMPORTANT = 4;

export const noLines = (): LinesByScore => ({
	0: 0,
	1: 0,
	2: 0,
	3: 0,
	4: 0,
	5: 0,
});

/**
 * The newest scores until `end`. A fast review can end before the first ones are there, and
 * they are still about its code.
 */
export function scoresOf(
	events: PrEvents,
	end: string | null,
): LinesByScore | null {
	const ready = events.importance_generated.filter(
		({ status }) => status === "ready",
	);
	const last =
		ready.findLast(({ at }) => end === null || at <= end) ?? ready[0];
	return last
		? {
				0: last.lines_unscored ?? 0,
				1: last.lines_skip ?? 0,
				2: last.lines_low ?? 0,
				3: last.lines_moderate ?? 0,
				4: last.lines_high ?? 0,
				5: last.lines_critical ?? 0,
			}
		: null;
}
