import {
	type ContextGap,
	gapLineCount,
	type HiddenLines,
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
	/** The header that a tag on this line names. Outside the diff, it is of the hunk before. */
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
			hidden: HiddenLines | null;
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

export interface DiffRowsInput {
	/** The full diff of the file. A line works the same in each part of it. */
	file: ParsedFileDiff;
	/** The hunks to show: all of `file`, or parts of them. */
	parts: readonly DiffHunk[];
	places: ReadonlyMap<string, LinePlace>;
	/** The gaps around the parts. */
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
	parts,
	places,
	gaps,
	sourceLines,
	openedIn,
	wholeFile,
	showsAll,
}: DiffRowsInput): DiffRow[] {
	const lineRow = (line: DiffLine, block: string): LineRow => {
		const { oldLine, newLine } = line;
		const place = places.get(lineLabel(line)) ?? null;
		const hunk =
			place?.hunk ??
			hunks.findLast(({ newStart }) => newStart <= (newLine ?? 0)) ??
			hunks[0];
		const hunkHeader = hunk?.header ?? "";
		return {
			kind: "line",
			key: `${block}\n${lineLabel(line)}-${line.kind}-${line.text}`,
			line,
			place,
			hunkHeader,
			block,
			findId: place
				? diffLineId(hunkHeader, line)
				: status === "deleted"
					? contextLineId("old", oldLine ?? 0)
					: contextLineId("new", newLine ?? 0),
		};
	};
	const gapRows = (gap: ContextGap): DiffRow[] => {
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
					? [
							{ kind: "no-source", key: `no-source ${gap.id}`, gap },
							// The diff has these lines, so nobody has to wait for them.
							...gap.diffLines.map((line) => lineRow(line, gap.id)),
						]
					: lines.map((line) => lineRow(line, gap.id));
		return gap.position === "tail"
			? [...content, ...buttons]
			: [...buttons, ...content];
	};

	const rows = parts.flatMap((part, index): DiffRow[] => {
		const gap = gaps.find(
			({ id }) =>
				id === (index === 0 ? "head" : `between-${index - 1}-${index}`),
		);
		const hasHeader =
			!wholeFile &&
			part.lines.length > 0 &&
			(gap === undefined || hiddenContextRange(gap, openedIn(gap)) !== null);
		const block = `${part.oldStart}-${part.newStart}-${part.header}`;
		return [
			...(gap ? gapRows(gap) : []),
			...(hasHeader
				? [{ kind: "header" as const, key: `header ${block}`, hunk: part }]
				: []),
			...part.lines.map((line) => lineRow(line, block)),
		];
	});
	const tail = gaps.find(({ position }) => position === "tail");
	return tail ? [...rows, ...gapRows(tail)] : rows;
}
