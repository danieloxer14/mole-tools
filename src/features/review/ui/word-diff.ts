import type { DiffLine } from "../../../shared/diff-parse";

/** Half-open character range within a diff line's text. */
export interface TextRange {
	start: number;
	end: number;
}

interface LineComparison {
	similarity: number;
	oldRanges: TextRange[];
	newRanges: TextRange[];
}

interface LinePair {
	oldLine: DiffLine;
	newLine: DiffLine;
	comparison: LineComparison;
}

const TOKEN = /[\p{L}\p{M}\p{N}_]+|\s+|[^\p{L}\p{M}\p{N}_\s]/gu;
/** Below this share of common text, a pair is a rewrite, not an edit. */
const MIN_SIMILARITY = 0.3;
/** Bounds on quadratic work, so huge blocks and minified lines stay cheap. */
const MAX_ALIGNED_PAIRS = 1_000;
const MAX_TOKEN_PAIRS = 40_000;

function tokenize(text: string): string[] {
	// The parser appends "\n\ No newline at end of file" to the line text.
	const end = text.indexOf("\n");
	return (end === -1 ? text : text.slice(0, end)).match(TOKEN) ?? [];
}

function isBlank(token: string): boolean {
	return token.trim() === "";
}

function visibleLength(tokens: readonly string[]): number {
	let length = 0;
	for (const token of tokens) if (!isBlank(token)) length += token.length;
	return length;
}

/** Ranges of the tokens not kept; ranges separated only by whitespace merge. */
function changedRanges(
	tokens: readonly string[],
	kept: ReadonlySet<number>,
): TextRange[] {
	const ranges: TextRange[] = [];
	let offset = 0;
	let gapIsBlank = false;
	for (const [index, token] of tokens.entries()) {
		const end = offset + token.length;
		if (kept.has(index)) {
			gapIsBlank &&= isBlank(token);
		} else {
			const previous = ranges.at(-1);
			if (previous && gapIsBlank) previous.end = end;
			else ranges.push({ start: offset, end });
			gapIsBlank = true;
		}
		offset = end;
	}
	return ranges;
}

/** Longest common subsequence by text length; null when not worth marking. */
function compareTokens(
	oldTokens: readonly string[],
	newTokens: readonly string[],
): LineComparison | null {
	const shortest = Math.min(oldTokens.length, newTokens.length);
	let prefix = 0;
	while (prefix < shortest && oldTokens[prefix] === newTokens[prefix]) prefix++;
	let suffix = 0;
	while (
		suffix < shortest - prefix &&
		oldTokens[oldTokens.length - 1 - suffix] ===
			newTokens[newTokens.length - 1 - suffix]
	) {
		suffix++;
	}
	const rows = oldTokens.length - prefix - suffix;
	const columns = newTokens.length - prefix - suffix;
	if (rows * columns > MAX_TOKEN_PAIRS) return null;

	const width = columns + 1;
	const common = new Uint32Array((rows + 1) * width);
	const at = (row: number, column: number) => common[row * width + column] ?? 0;
	for (let row = rows - 1; row >= 0; row--) {
		const token = oldTokens[prefix + row] ?? "";
		for (let column = columns - 1; column >= 0; column--) {
			common[row * width + column] =
				token === newTokens[prefix + column]
					? at(row + 1, column + 1) + token.length
					: Math.max(at(row + 1, column), at(row, column + 1));
		}
	}

	const oldKept = new Set<number>();
	const newKept = new Set<number>();
	const keep = (oldIndex: number, newIndex: number) => {
		oldKept.add(oldIndex);
		newKept.add(newIndex);
	};
	for (let index = 0; index < prefix; index++) keep(index, index);
	for (let index = 1; index <= suffix; index++) {
		keep(oldTokens.length - index, newTokens.length - index);
	}
	let row = 0;
	let column = 0;
	while (row < rows && column < columns) {
		if (oldTokens[prefix + row] === newTokens[prefix + column]) {
			keep(prefix + row++, prefix + column++);
		} else if (at(row + 1, column) >= at(row, column + 1)) {
			row++;
		} else {
			column++;
		}
	}

	const total = visibleLength(oldTokens) + visibleLength(newTokens);
	const shared = visibleLength(
		oldTokens.filter((_, index) => oldKept.has(index)),
	);
	const similarity = total === 0 ? 0 : (2 * shared) / total;
	if (similarity < MIN_SIMILARITY) return null;
	return {
		similarity,
		oldRanges: changedRanges(oldTokens, oldKept),
		newRanges: changedRanges(newTokens, newKept),
	};
}

/**
 * Pair removed with added lines, in order, to maximize total similarity.
 * Blocks too large to align pair by position instead.
 */
function pairLines(
	removed: readonly DiffLine[],
	added: readonly DiffLine[],
): LinePair[] {
	const oldTokens = removed.map((line) => tokenize(line.text));
	const newTokens = added.map((line) => tokenize(line.text));
	const pair = (oldIndex: number, newIndex: number): LinePair | null => {
		const oldLine = removed[oldIndex];
		const newLine = added[newIndex];
		if (!oldLine || !newLine) return null;
		const comparison = compareTokens(
			oldTokens[oldIndex] ?? [],
			newTokens[newIndex] ?? [],
		);
		return comparison && { oldLine, newLine, comparison };
	};

	if (removed.length * added.length > MAX_ALIGNED_PAIRS) {
		return removed.flatMap((_, index) => pair(index, index) ?? []);
	}

	const width = added.length + 1;
	const best = new Float64Array((removed.length + 1) * width);
	const at = (row: number, column: number) => best[row * width + column] ?? 0;
	const candidates = removed.map((_, row) =>
		added.map((_, column) => pair(row, column)),
	);
	const pairedScore = (row: number, column: number) => {
		const candidate = candidates[row]?.[column];
		return candidate
			? candidate.comparison.similarity + at(row + 1, column + 1)
			: 0;
	};
	for (let row = removed.length - 1; row >= 0; row--) {
		for (let column = added.length - 1; column >= 0; column--) {
			best[row * width + column] = Math.max(
				pairedScore(row, column),
				at(row + 1, column),
				at(row, column + 1),
			);
		}
	}

	const pairs: LinePair[] = [];
	let row = 0;
	let column = 0;
	while (row < removed.length && column < added.length) {
		const candidate = candidates[row]?.[column];
		if (candidate && pairedScore(row, column) === at(row, column)) {
			pairs.push(candidate);
			row++;
			column++;
		} else if (at(row + 1, column) >= at(row, column + 1)) {
			row++;
		} else {
			column++;
		}
	}
	return pairs;
}

/**
 * The changed words of each edited line in a hunk. Lines without an entry are
 * context, pure additions or deletions, or rewrites with too little in common.
 */
export function hunkWordChanges(
	lines: readonly DiffLine[],
): ReadonlyMap<DiffLine, readonly TextRange[]> {
	const changes = new Map<DiffLine, readonly TextRange[]>();
	let index = 0;
	while (index < lines.length) {
		const removedStart = index;
		while (lines[index]?.kind === "del") index++;
		const addedStart = index;
		while (lines[index]?.kind === "add") index++;
		if (index === removedStart) {
			index++;
			continue;
		}
		if (addedStart === removedStart || addedStart === index) continue;
		for (const { oldLine, newLine, comparison } of pairLines(
			lines.slice(removedStart, addedStart),
			lines.slice(addedStart, index),
		)) {
			if (comparison.oldRanges.length > 0)
				changes.set(oldLine, comparison.oldRanges);
			if (comparison.newRanges.length > 0)
				changes.set(newLine, comparison.newRanges);
		}
	}
	return changes;
}
