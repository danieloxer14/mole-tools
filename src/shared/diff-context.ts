import type { DiffHunk, DiffLine } from "./diff-parse";

export const CONTEXT_CHUNK_SIZE = 20;

export type ContextGapPosition = "head" | "between" | "tail";

/** Source lines omitted between diff hunks. */
export interface ContextGap {
	id: string;
	position: ContextGapPosition;
	oldStart: number;
	oldEnd: number;
	newStart: number;
	newEnd: number;
	/** The changed and unchanged lines of the diff that no part shows. */
	diffLines: readonly DiffLine[];
}

/**
 * Splits UTF-8 source into displayed lines. A terminal newline terminates the
 * preceding line; it does not create an extra, empty line-numbered row.
 */
export function splitSourceLines(source: string): string[] {
	if (source.length === 0) return [];
	const lines = source.split(/\r?\n/);
	if (/\r?\n$/.test(source)) lines.pop();
	return lines;
}

/** Git gives a side with no lines the number of the line before it. */
export const firstLine = (start: number, count: number) =>
	count === 0 ? start + 1 : start;

/**
 * The lines around and between the shown parts of a file diff. A change that no part
 * shows is in a gap, and never looks like unchanged code. Without `parts`, the full diff
 * shows. The tail needs the line count of the new file. It is null while the source is
 * not there, and for a deleted file: its diff has all lines.
 */
export function diffContextGaps(
	full: readonly DiffHunk[],
	sourceLineCount: number | null,
	parts: readonly DiffHunk[] = full,
): ContextGap[] {
	const last = parts.at(-1);
	if (!last) return [];
	const lines = full.flatMap((hunk) => hunk.lines);
	const gaps: ContextGap[] = [];
	const addGap = (gap: Omit<ContextGap, "diffLines">) => {
		if (gap.oldEnd < gap.oldStart && gap.newEnd < gap.newStart) return;
		const diffLines = lines.filter(({ oldLine, newLine }) =>
			newLine === null
				? oldLine !== null && gap.oldStart <= oldLine && oldLine <= gap.oldEnd
				: gap.newStart <= newLine && newLine <= gap.newEnd,
		);
		gaps.push({ ...gap, diffLines });
	};
	let oldStart = 1;
	let newStart = 1;
	for (const [index, part] of parts.entries()) {
		const position = index === 0 ? "head" : "between";
		const partOld = firstLine(part.oldStart, part.oldLines);
		const partNew = firstLine(part.newStart, part.newLines);
		addGap({
			id: index === 0 ? "head" : `between-${index - 1}-${index}`,
			position,
			oldStart,
			oldEnd: partOld - 1,
			newStart,
			newEnd: partNew - 1,
		});
		oldStart = partOld + part.oldLines;
		newStart = partNew + part.newLines;
	}
	// Without the source, the file ends for us at the last line of its diff.
	const lastLine = (side: "oldLine" | "newLine", start: number) =>
		lines.reduce((end, line) => Math.max(end, line[side] ?? 0), start - 1);
	const shift = full.reduce(
		(sum, hunk) => sum + hunk.newLines - hunk.oldLines,
		0,
	);
	const newEnd = Math.max(sourceLineCount ?? 0, lastLine("newLine", newStart));
	addGap({
		id: "tail",
		position: "tail",
		oldStart,
		oldEnd:
			sourceLineCount === null
				? lastLine("oldLine", oldStart)
				: Math.max(newEnd - shift, lastLine("oldLine", oldStart)),
		newStart,
		newEnd,
	});
	return gaps;
}

/** Every line of a gap. Without the source, unchanged lines have no text. */
function gapLines(
	gap: ContextGap,
	sourceLines: readonly string[] | null,
): DiffLine[] {
	const lines: DiffLine[] = [];
	let oldLine = gap.oldStart;
	let newLine = gap.newStart;
	const addUnchanged = () => {
		lines.push({
			kind: "context",
			oldLine,
			newLine,
			text: sourceLines?.[newLine - 1] ?? "",
		});
		oldLine++;
		newLine++;
	};
	for (const line of gap.diffLines) {
		while (
			line.newLine === null
				? oldLine < (line.oldLine ?? 0)
				: newLine < line.newLine
		)
			addUnchanged();
		lines.push(line);
		if (line.oldLine !== null) oldLine++;
		if (line.newLine !== null) newLine++;
	}
	while (newLine <= gap.newEnd) addUnchanged();
	return lines;
}

export function gapLineCount(gap: ContextGap): number {
	const removed = gap.diffLines.filter(({ kind }) => kind === "del");
	return gap.newEnd - gap.newStart + 1 + removed.length;
}

/**
 * Returns the currently revealed portion of a gap. Head gaps grow backwards
 * from their hunk; tail and inter-hunk gaps grow forwards. Null when the source
 * is missing and the portion needs it.
 */
export function revealedContextLines(
	gap: ContextGap,
	sourceLines: readonly string[] | null,
	revealedCount: number,
): DiffLine[] | null {
	const total = gapLineCount(gap);
	const count = Math.min(Math.max(revealedCount, 0), total);
	if (sourceLines === null && total > gap.diffLines.length) return null;
	const lines = gapLines(gap, sourceLines);
	return gap.position === "head"
		? lines.slice(total - count)
		: lines.slice(0, count);
}

export interface HiddenLines {
	startLine: number;
	endLine: number;
	/** How many of them are changes. */
	changes: number;
}

/**
 * Lines still hidden by the requested reveal count, in new-file coordinates. A
 * part that only hides removed lines gives their old-file coordinates.
 */
export function hiddenContextRange(
	gap: ContextGap,
	revealedCount: number,
): HiddenLines | null {
	const total = gapLineCount(gap);
	const count = Math.min(Math.max(revealedCount, 0), total);
	if (count === total) return null;
	if (gap.diffLines.length === 0)
		return gap.position === "head"
			? { startLine: gap.newStart, endLine: gap.newEnd - count, changes: 0 }
			: { startLine: gap.newStart + count, endLine: gap.newEnd, changes: 0 };
	const lines = gapLines(gap, null);
	const hidden =
		gap.position === "head"
			? lines.slice(0, total - count)
			: lines.slice(count);
	const added = hidden.flatMap(({ newLine }) => newLine ?? []);
	const numbers =
		added.length > 0 ? added : hidden.flatMap(({ oldLine }) => oldLine ?? []);
	return {
		startLine: numbers[0] ?? 0,
		endLine: numbers.at(-1) ?? 0,
		changes: hidden.filter(({ kind }) => kind !== "context").length,
	};
}
