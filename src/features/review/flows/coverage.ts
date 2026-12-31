import type { ParsedFileDiff } from "../../../shared/diff-parse";
import type { FlowStep, LineRange } from "./schema";
import {
	type ChangedLine,
	changedLineOf,
	changedLines,
	filePath,
	lineKey,
	linesOf,
} from "./step-lines";

/** Puts every changed line in exactly one step. */

export interface ProposedStep {
	source: "agent" | "app";
	title: string;
	ranges: LineRange[];
}

export function toRanges(lines: readonly ChangedLine[]): LineRange[] {
	const ranges: LineRange[] = [];
	const sorted = lines.toSorted(
		(a, b) =>
			a.path.localeCompare(b.path) ||
			a.side.localeCompare(b.side) ||
			a.line - b.line,
	);
	for (const { path, side, line } of sorted) {
		const last = ranges.at(-1);
		if (last?.path === path && last.side === side && last.endLine + 1 === line)
			last.endLine = line;
		else ranges.push({ path, side, startLine: line, endLine: line });
	}
	return ranges;
}

/** A few lines, such as a closing bracket or an import, say nothing alone. */
const SMALL_GAP = 3;

/**
 * Finds a step for three kinds of left-out lines. A blank line, and up to `SMALL_GAP`
 * lines in a row, go to the nearest step in their block of changes. A deleted line goes
 * to the step that has the rest of the block, when there is only one.
 */
function fillGaps(
	diff: readonly ParsedFileDiff[],
	free: Map<string, ChangedLine>,
	owners: Map<string, ChangedLine[]>,
): void {
	const fillBlock = (block: readonly { key: string; text: string }[]) => {
		const isFree = block.map(({ key }) => free.has(key));
		const found = new Set(
			block.flatMap(({ key }) => {
				const owner = owners.get(key);
				return owner ? [owner] : [];
			}),
		);
		const [only] = found;
		for (const [index, { key, text }] of block.entries()) {
			const line = free.get(key);
			if (!line) continue;
			const start = isFree.lastIndexOf(false, index) + 1;
			const end = isFree.indexOf(false, index);
			const gap = (end === -1 ? block.length : end) - start;
			const near = [
				...block.slice(0, index).toReversed(),
				...block.slice(index + 1),
			].find((other) => owners.has(other.key));
			const owner =
				text.trim() === "" || gap <= SMALL_GAP
					? near && owners.get(near.key)
					: line.side === "old" && found.size === 1
						? only
						: undefined;
			if (!owner) continue;
			free.delete(key);
			owner.push(line);
		}
	};
	for (const file of diff)
		for (const { lines } of file.hunks) {
			let block: { key: string; text: string }[] = [];
			for (const line of lines) {
				const place = changedLineOf(file, line);
				if (place) block.push({ key: lineKey(place), text: line.text });
				else {
					fillBlock(block);
					block = [];
				}
			}
			fillBlock(block);
		}
}

/**
 * The steps, with their IDs. The first step that asks for a line gets it, and a step with
 * no line is left out. "Other changes" has what no step asked for.
 */
export function toSteps(
	proposed: readonly ProposedStep[],
	/** The final diff, also with the files that `isIgnored` hides. */
	diff: readonly ParsedFileDiff[],
	isIgnored: (path: string) => boolean,
): FlowStep[] {
	const shown = diff.filter((file) => !isIgnored(filePath(file)));
	const free = changedLines(shown);
	const owners = new Map<string, ChangedLine[]>();
	const owned = proposed.map(({ ranges }) => {
		const own: ChangedLine[] = [];
		for (const line of ranges.flatMap(linesOf))
			if (free.delete(lineKey(line))) {
				own.push(line);
				owners.set(lineKey(line), own);
			}
		return own;
	});
	fillGaps(shown, free, owners);
	const steps = proposed.flatMap(({ source, title }, index) => {
		const own = owned[index] ?? [];
		return own.length > 0 ? [{ source, title, ranges: toRanges(own) }] : [];
	});
	const files = diff.flatMap((file): FlowStep["files"] => {
		const path = filePath(file);
		if (isIgnored(path)) return [{ path, reason: "ignored" }];
		if (file.hunks.length > 0) return [];
		if (file.binary) return [{ path, reason: "binary" }];
		return [{ path, reason: file.status === "renamed" ? "rename" : "no-text" }];
	});
	const rest = { source: "rest" as const, title: "Other changes" };
	return [
		...steps.map((step) => ({ ...step, files: [] })),
		...(free.size > 0 || files.length > 0
			? [{ ...rest, ranges: toRanges([...free.values()]), files }]
			: []),
	].map((step, index) => ({ id: `s${index + 1}`, texts: null, ...step }));
}

/** Changed lines that are not in exactly one step. There must be none. */
export function badLines(
	steps: readonly FlowStep[],
	diff: readonly ParsedFileDiff[],
): string[] {
	const listed = new Set(
		steps.flatMap(({ files }) => files.map(({ path }) => path)),
	);
	const count = new Map<string, number>();
	for (const line of steps.flatMap(({ ranges }) => ranges.flatMap(linesOf)))
		count.set(lineKey(line), (count.get(lineKey(line)) ?? 0) + 1);
	const expected = changedLines(
		diff.filter((file) => !listed.has(filePath(file))),
	);
	return [...new Set([...expected.keys(), ...count.keys()])].filter(
		(key) => count.get(key) !== 1 || !expected.has(key),
	);
}
