import { firstLine } from "../../../shared/diff-context";
import type {
	DiffHunk,
	DiffLine,
	ParsedFileDiff,
} from "../../../shared/diff-parse";
import type { LineRange } from "./schema";

/** The lines of a step in the final diff. The server and the page both use this. */

const CONTEXT_LINES = 3;

export interface ChangedLine {
	path: string;
	side: "new" | "old";
	line: number;
}

type StepRanges = { ranges: readonly LineRange[] };

export const lineKey = ({ path, side, line }: ChangedLine): string =>
	`${side}\0${path}\0${line}`;

/** The path that `files` and `viewedFiles` use for a file of the diff. */
export function filePath(file: ParsedFileDiff): string {
	return file.newPath ?? file.oldPath ?? "";
}

/** The line's place in the diff. Null for an unchanged line. */
export function changedLineOf(
	file: ParsedFileDiff,
	{ kind, oldLine, newLine }: DiffLine,
): ChangedLine | null {
	if (kind === "add" && file.newPath && newLine !== null)
		return { path: file.newPath, side: "new", line: newLine };
	if (kind === "del" && file.oldPath && oldLine !== null)
		return { path: file.oldPath, side: "old", line: oldLine };
	return null;
}

export function changedLines(
	diff: readonly ParsedFileDiff[],
): Map<string, ChangedLine> {
	return new Map(
		diff.flatMap((file) =>
			file.hunks.flatMap(({ lines }) =>
				lines.flatMap((line): [string, ChangedLine][] => {
					const place = changedLineOf(file, line);
					return place ? [[lineKey(place), place]] : [];
				}),
			),
		),
	);
}

export function linesOf({
	path,
	side,
	startLine,
	endLine,
}: LineRange): ChangedLine[] {
	return Array.from({ length: endLine - startLine + 1 }, (_, index) => ({
		path,
		side,
		line: startLine + index,
	}));
}

export function hasLine(step: StepRanges, place: ChangedLine): boolean {
	return step.ranges.some(
		({ path, side, startLine, endLine }) =>
			path === place.path &&
			side === place.side &&
			startLine <= place.line &&
			place.line <= endLine,
	);
}

/** The code that Git writes after the numbers of a header. */
const sectionIn = (header: string) => /^@@[^@]*@@(.*)$/.exec(header)?.[1] ?? "";

/** The lines of a hunk to show: the step's own, with unchanged lines near them. */
function shownLines(hunk: DiffHunk, own: readonly boolean[]): boolean[] {
	const shown = own.map(
		(isOwn, index) =>
			isOwn ||
			(hunk.lines[index]?.kind === "context" &&
				own
					.slice(Math.max(0, index - CONTEXT_LINES), index + CONTEXT_LINES + 1)
					.some(Boolean)),
	);
	// A few hidden lines take less space than the button that shows them.
	let start = 0;
	while (start < shown.length) {
		let end = start;
		while (end < shown.length && !shown[end]) end++;
		if (start > 0 && end < shown.length && end - start <= CONTEXT_LINES)
			shown.fill(true, start, end);
		start = end + 1;
	}
	return shown;
}

/** The reverse of `firstLine`. */
const startOf = (cursor: number, count: number) =>
	count === 0 ? cursor - 1 : cursor;

/** What a step has in one file. */
export interface StepFile {
	/** The full diff of the file. */
	file: ParsedFileDiff;
	/** Hunks with the lines of the step, and a few lines around them. */
	parts: DiffHunk[];
	/** Changed lines of the step. */
	insertions: number;
	deletions: number;
}

/** The files of a step, with the parts of their diffs to show. */
export function stepFiles(
	step: StepRanges,
	diff: readonly ParsedFileDiff[],
): StepFile[] {
	const paths = new Set(step.ranges.map(({ path }) => path));
	return diff.flatMap((file) => {
		if (!paths.has(file.newPath ?? "") && !paths.has(file.oldPath ?? ""))
			return [];
		let insertions = 0;
		let deletions = 0;
		const parts = file.hunks.flatMap((hunk) => {
			const own = hunk.lines.map((line) => {
				const place = changedLineOf(file, line);
				if (!place || !hasLine(step, place)) return false;
				if (place.side === "new") insertions++;
				else deletions++;
				return true;
			});
			return own.some(Boolean) ? partsOf(hunk, own) : [];
		});
		return parts.length > 0 ? [{ file, parts, insertions, deletions }] : [];
	});
}

/** Splits a hunk where it has lines that do not show. */
function partsOf(hunk: DiffHunk, own: readonly boolean[]): DiffHunk[] {
	const shown = shownLines(hunk, own);
	const section = sectionIn(hunk.header);
	const parts: DiffHunk[] = [];
	let oldCursor = firstLine(hunk.oldStart, hunk.oldLines);
	let newCursor = firstLine(hunk.newStart, hunk.newLines);
	let start = 0;
	while (start < shown.length) {
		let end = start + 1;
		while (end < shown.length && shown[end] === shown[start]) end++;
		const lines = hunk.lines.slice(start, end);
		const oldLines = lines.filter(({ oldLine }) => oldLine !== null).length;
		const newLines = lines.filter(({ newLine }) => newLine !== null).length;
		// Unchanged lines behind the code of another step say nothing alone.
		if (shown[start] && own.slice(start, end).some(Boolean)) {
			const oldStart = startOf(oldCursor, oldLines);
			const newStart = startOf(newCursor, newLines);
			parts.push({
				header: `@@ -${oldStart},${oldLines} +${newStart},${newLines} @@${section}`,
				oldStart,
				oldLines,
				newStart,
				newLines,
				lines,
			});
		}
		oldCursor += oldLines;
		newCursor += newLines;
		start = end;
	}
	return parts;
}
