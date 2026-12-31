import { firstLine, splitSourceLines } from "../../../shared/diff-context";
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
	return (
		splitLines(hunk.lines, shown, {
			old: firstLine(hunk.oldStart, hunk.oldLines),
			new: firstLine(hunk.newStart, hunk.newLines),
		})
			// Unchanged lines behind the code of another step say nothing alone.
			.filter(({ start, lines }) =>
				own.slice(start, start + lines.length).some(Boolean),
			)
			.map((run) => toPart(run, section))
	);
}

/** Lines that show, one after the other. */
interface Run {
	/** The index of the first line. */
	start: number;
	lines: DiffLine[];
	oldStart: number;
	newStart: number;
}

/** The runs of lines that show. `startsAt` begins a new one in the middle. */
function splitLines(
	lines: readonly DiffLine[],
	shown: readonly boolean[],
	first: { old: number; new: number },
	startsAt: (index: number) => boolean = () => false,
): Run[] {
	const runs: Run[] = [];
	let oldStart = first.old;
	let newStart = first.new;
	for (const [index, line] of lines.entries()) {
		if (shown[index]) {
			const run = runs.at(-1);
			if (run && run.start + run.lines.length === index && !startsAt(index))
				run.lines.push(line);
			else runs.push({ start: index, lines: [line], oldStart, newStart });
		}
		if (line.oldLine !== null) oldStart++;
		if (line.newLine !== null) newStart++;
	}
	return runs;
}

function toPart(run: Run, section: string): DiffHunk {
	const { lines } = run;
	const oldLines = lines.filter(({ oldLine }) => oldLine !== null).length;
	const newLines = lines.filter(({ newLine }) => newLine !== null).length;
	const oldStart = startOf(run.oldStart, oldLines);
	const newStart = startOf(run.newStart, newLines);
	return {
		header: `@@ -${oldStart},${oldLines} +${newStart},${newLines} @@${section}`,
		oldStart,
		oldLines,
		newStart,
		newLines,
		lines,
	};
}

/** Every line of a file that still exists, with the changes of its diff. */
export function fileLines(
	{ hunks }: Pick<ParsedFileDiff, "hunks">,
	source: string,
): DiffLine[] {
	const sourceLines = splitSourceLines(source);
	const lines: DiffLine[] = [];
	let oldLine = 1;
	let newLine = 1;
	const addUnchanged = (end: number) => {
		for (; newLine < end; oldLine++, newLine++)
			lines.push({
				kind: "context",
				oldLine,
				newLine,
				text: sourceLines[newLine - 1] ?? "",
			});
	};
	for (const hunk of hunks) {
		addUnchanged(firstLine(hunk.newStart, hunk.newLines));
		for (const line of hunk.lines) {
			lines.push(line);
			if (line.oldLine !== null) oldLine++;
			if (line.newLine !== null) newLine++;
		}
	}
	addUnchanged(sourceLines.length + 1);
	return lines;
}

export interface CodeRange {
	startLine: number;
	endLine: number;
}

/** The place of a range of final lines, with the lines that its first line replaces. */
export function rangeIn(
	all: readonly DiffLine[],
	{ startLine, endLine }: CodeRange,
): { start: number; end: number } | null {
	let start = all.findIndex(({ newLine }) => newLine === startLine);
	const end = all.findLastIndex(
		({ newLine }) => newLine !== null && newLine <= endLine,
	);
	if (start < 0 || end < start) return null;
	while (all[start - 1]?.kind === "del") start--;
	return { start, end };
}

/**
 * The parts, with more lines of the same file. An unchanged line in `lines` gets the
 * unchanged lines around it. A range starts its own part, unless the parts have its first
 * line. `starts` has the range of each such part.
 */
export function withMoreLines<T extends CodeRange>(
	{ file, parts }: Pick<StepFile, "file" | "parts">,
	source: string,
	lines: readonly number[],
	ranges: readonly T[],
): { parts: readonly DiffHunk[]; starts: ReadonlyMap<DiffHunk, T> } {
	const all = fileLines(file, source);
	const idOf = ({ oldLine, newLine }: DiffLine) => `${oldLine}:${newLine}`;
	const sections = new Map(
		parts.flatMap(({ header, lines }) =>
			lines.map((line) => [idOf(line), sectionIn(header)]),
		),
	);
	const shown = all.map((line) => sections.has(idOf(line)));
	const count = shown.filter(Boolean).length;
	for (const number of lines) {
		const index = all.findIndex(({ newLine }) => newLine === number);
		const isUnchanged = (at: number) => all[at]?.kind === "context";
		if (shown[index] || !isUnchanged(index)) continue;
		let start = index;
		let end = index;
		while (index - start < CONTEXT_LINES && isUnchanged(start - 1)) start--;
		while (end - index < CONTEXT_LINES && isUnchanged(end + 1)) end++;
		shown.fill(true, start, end + 1);
	}
	const rangeAt = new Map<number, T>();
	for (const range of ranges) {
		const found = rangeIn(all, range);
		if (!found) continue;
		if (!shown[found.start]) rangeAt.set(found.start, range);
		shown.fill(true, found.start, found.end + 1);
	}
	const starts = new Map<DiffHunk, T>();
	if (shown.filter(Boolean).length === count) return { parts, starts };
	const next = splitLines(all, shown, { old: 1, new: 1 }, (index) =>
		rangeAt.has(index),
	).map((run) => {
		const section = run.lines
			.map((line) => sections.get(idOf(line)))
			.find(Boolean);
		const part = toPart(run, section ?? "");
		const range = rangeAt.get(run.start);
		if (range) starts.set(part, range);
		return part;
	});
	return { parts: next, starts };
}
