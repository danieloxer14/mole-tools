import {
	type ContextGap,
	diffContextGaps,
	gapLineCount,
	hiddenContextRange,
	revealedContextLines,
} from "../../../../shared/diff-context";
import type {
	DiffHunk,
	DiffLine,
	ParsedFileDiff,
} from "../../../../shared/diff-parse";
import { contextLineId, diffLineId } from "../components/find";
import { hunkWordChanges, type TextRange } from "../word-diff";

/** Where a line is in the diff of its file. Only such a line can have a comment. */
export interface LinePlace {
	hunk: DiffHunk;
	hunkIndex: number;
	/** The changed words of the line. */
	changes: readonly TextRange[] | undefined;
}

export interface LineRow {
	kind: "line";
	key: string;
	line: DiffLine;
	/** Null for a line that is not in the diff. */
	place: LinePlace | null;
	/** The header that a tag on this line names. In a gap, it is of the hunk before it. */
	hunkHeader: string;
	/** Rows of one hunk, or of one gap, are one block. */
	block: string;
	findId: string;
}

/** One row of the diff table, without the comments below it. */
export type DiffRow =
	| LineRow
	| { kind: "header"; key: string; hunk: DiffHunk }
	| {
			kind: "gap";
			key: string;
			gap: ContextGap;
			/** The lines that the user can still show. Null when all of them show. */
			hidden: { startLine: number; endLine: number } | null;
	  }
	| { kind: "no-source"; key: string; gap: ContextGap };

export const lineLabel = ({ oldLine, newLine }: DiffLine): string =>
	`${oldLine ?? ""}\n${newLine ?? ""}`;

/** The place of each line, by its label. A line is in one hunk only. */
export function linePlaces(
	hunks: readonly DiffHunk[],
): ReadonlyMap<string, LinePlace> {
	return new Map(
		hunks.flatMap((hunk, hunkIndex) => {
			const changes = hunkWordChanges(hunk.lines);
			return hunk.lines.map((line): [string, LinePlace] => [
				lineLabel(line),
				{ hunk, hunkIndex, changes: changes.get(line) },
			]);
		}),
	);
}

/** The lines that the diff leaves out, before, between and after its hunks. */
export const gapsOf = (
	file: ParsedFileDiff,
	sourceLines: readonly string[] | null,
): ContextGap[] => diffContextGaps(file.hunks, sourceLines?.length ?? null);

export interface DiffRowsInput {
	file: ParsedFileDiff;
	places: ReadonlyMap<string, LinePlace>;
	gaps: readonly ContextGap[];
	/** The lines of the file. Null while they load, or when nobody has them. */
	sourceLines: readonly string[] | null;
	/** How many lines of a gap the user has opened. */
	openedIn: (gap: ContextGap) => number;
	wholeFile: boolean;
	/** Find shows every line of the file, and no buttons between them. */
	showsAll: boolean;
}

/** Every row of the table, from top to bottom. */
export function diffRows({
	file: { hunks, status },
	places,
	gaps,
	sourceLines,
	openedIn,
	wholeFile,
	showsAll,
}: DiffRowsInput): DiffRow[] {
	const side = status === "deleted" ? "old" : "new";
	const lineRow = (
		line: DiffLine,
		row: Pick<LineRow, "place" | "hunkHeader" | "block" | "findId">,
	): LineRow => ({
		kind: "line",
		key: `${row.block}\n${lineLabel(line)}-${line.kind}-${line.text}`,
		line,
		...row,
	});
	const gapRows = (gap: ContextGap, hunkHeader: string): DiffRow[] => {
		const opened = showsAll ? gapLineCount(gap) : openedIn(gap);
		const hidden = hiddenContextRange(gap, opened);
		const lines = revealedContextLines(gap, sourceLines, opened);
		const hasButtons =
			!wholeFile &&
			!showsAll &&
			(hidden !== null || gap.position === "between");
		const buttons: DiffRow[] = hasButtons
			? [{ kind: "gap", key: `gap ${gap.id}`, gap, hidden }]
			: [];
		const content: DiffRow[] =
			opened === 0
				? []
				: lines === null
					? [{ kind: "no-source", key: `no-source ${gap.id}`, gap }]
					: lines.map(({ oldLine, newLine, text }) =>
							lineRow(
								{ kind: "context", oldLine, newLine, text },
								{
									place: null,
									hunkHeader,
									block: gap.id,
									findId: contextLineId(
										side,
										side === "old" ? oldLine : newLine,
									),
								},
							),
						);
		return gap.position === "tail"
			? [...content, ...buttons]
			: [...buttons, ...content];
	};

	const rows = hunks.flatMap((hunk, index): DiffRow[] => {
		const gap = gaps.find(
			({ id }) =>
				id === (index === 0 ? "head" : `between-${index - 1}-${index}`),
		);
		const hasHeader =
			!wholeFile &&
			hunk.lines.length > 0 &&
			(gap === undefined || hiddenContextRange(gap, openedIn(gap)) !== null);
		const block = `${hunk.oldStart}-${hunk.newStart}-${hunk.header}`;
		return [
			...(gap ? gapRows(gap, (hunks[index - 1] ?? hunk).header) : []),
			...(hasHeader
				? [{ kind: "header" as const, key: `header ${block}`, hunk }]
				: []),
			...hunk.lines.map((line) =>
				lineRow(line, {
					place: places.get(lineLabel(line)) ?? null,
					hunkHeader: hunk.header,
					block,
					findId: diffLineId(hunk.header, line),
				}),
			),
		];
	});
	const last = hunks.at(-1);
	const tail = gaps.find(({ position }) => position === "tail");
	return last && tail ? [...rows, ...gapRows(tail, last.header)] : rows;
}
