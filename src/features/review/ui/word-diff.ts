import type { DiffLine } from "../../../shared/diff-parse";

/** Half-open character range within a diff line's text. */
export interface TextRange {
	start: number;
	end: number;
}

/** A word or symbol. The space around it is not a token. */
interface Token extends TextRange {
	text: string;
	line: DiffLine;
}

interface Match {
	oldIndex: number;
	newIndex: number;
}

/** Consecutive matches between one removed line and one added line. */
interface Link {
	oldLine: DiffLine;
	newLine: DiffLine;
	sharedLength: number;
	first: Match;
	last: Match;
}

/** The full text of removed and added lines that are related. */
interface LineGroup {
	oldTokens: readonly Token[];
	newTokens: readonly Token[];
}

type WordChanges = Map<DiffLine, TextRange[]>;

const TOKEN = /[\p{L}\p{M}\p{N}_]+|[^\p{L}\p{M}\p{N}_\s]/gu;
/** Below this share of common text, a group of lines is a rewrite. */
const MIN_SIMILARITY = 0.3;
/** Share of the shorter line that must match before two lines are related. */
const MIN_LINK = 0.3;
/** Added to a match that continues a run, so stray matches lose to runs. */
const RUN_BONUS = 1;
/** Bounds on quadratic work, so huge blocks and minified lines stay cheap. */
const MAX_BLOCK_TOKEN_PAIRS = 1_000_000;
const MAX_LINE_TOKEN_PAIRS = 40_000;

/**
 * Line text without its line break: a CRLF file keeps "\r", and the parser
 * appends "\n\ No newline at end of file".
 */
function lineText(line: DiffLine): string {
	const end = line.text.search(/\r?\n|\r$/);
	return end === -1 ? line.text : line.text.slice(0, end);
}

function tokenize(line: DiffLine): Token[] {
	return Array.from(lineText(line).matchAll(TOKEN), ({ 0: text, index }) => ({
		text,
		line,
		start: index,
		end: index + text.length,
	}));
}

function textLength(tokens: readonly Token[]): number {
	let length = 0;
	for (const token of tokens) length += token.text.length;
	return length;
}

/** Longest common subsequence by text length, preferring unbroken runs. */
function matchTokens(
	oldTokens: readonly Token[],
	newTokens: readonly Token[],
): Match[] {
	const ids = new Map<string, number>();
	const toIds = (tokens: readonly Token[]) =>
		Uint32Array.from(tokens, ({ text }) => {
			const id = ids.get(text) ?? ids.size;
			ids.set(text, id);
			return id;
		});
	const oldIds = toIds(oldTokens);
	const newIds = toIds(newTokens);
	const width = newIds.length + 1;
	// Per position: the best score from there on, and the best that starts by
	// matching there (0 when the tokens differ).
	const best = new Uint32Array((oldIds.length + 1) * width);
	const matching = new Uint32Array(best.length);
	const bestAt = (index: number) => best[index] ?? 0;
	const matchingAt = (index: number) => matching[index] ?? 0;
	const continuedAt = (index: number) =>
		matchingAt(index) && matchingAt(index) + RUN_BONUS;

	for (let row = oldIds.length - 1; row >= 0; row--) {
		const id = oldIds[row];
		const length = oldTokens[row]?.text.length ?? 0;
		for (let column = newIds.length - 1; column >= 0; column--) {
			const index = row * width + column;
			const next = index + width + 1;
			if (id === newIds[column]) {
				matching[index] = length + Math.max(bestAt(next), continuedAt(next));
			}
			best[index] = Math.max(
				matchingAt(index),
				bestAt(index + width),
				bestAt(index + 1),
			);
		}
	}

	const matches: Match[] = [];
	let row = 0;
	let column = 0;
	let inRun = false;
	while (row < oldIds.length && column < newIds.length) {
		const index = row * width + column;
		if (
			inRun ||
			(matchingAt(index) > 0 && matchingAt(index) === bestAt(index))
		) {
			matches.push({ oldIndex: row++, newIndex: column++ });
			const next = index + width + 1;
			inRun = matchingAt(next) > 0 && continuedAt(next) >= bestAt(next);
		} else if (bestAt(index + width) >= bestAt(index + 1)) {
			row++;
		} else {
			column++;
		}
	}
	return matches;
}

/** All tokens on the lines from the first to the last of two tokens. */
function wholeLines(
	tokens: readonly Token[],
	first: number,
	last: number,
): readonly Token[] {
	let start = first;
	while (start > 0 && tokens[start - 1]?.line === tokens[first]?.line) start--;
	let end = last + 1;
	while (end < tokens.length && tokens[end]?.line === tokens[last]?.line) end++;
	return tokens.slice(start, end);
}

function sharesLine(a: Link, b: Link): boolean {
	return a.oldLine === b.oldLine || a.newLine === b.newLine;
}

/**
 * Split a block into groups of related lines. Lines that were split or joined
 * share a group; lines related to nothing on the other side have none.
 */
function relatedLines(
	oldTokens: readonly Token[],
	newTokens: readonly Token[],
): LineGroup[] {
	const lengths = new Map<DiffLine, number>();
	for (const { line, text } of [...oldTokens, ...newTokens]) {
		lengths.set(line, (lengths.get(line) ?? 0) + text.length);
	}

	const links: Link[] = [];
	for (const match of matchTokens(oldTokens, newTokens)) {
		const oldToken = oldTokens[match.oldIndex];
		const newToken = newTokens[match.newIndex];
		if (!oldToken || !newToken) continue;
		let link = links.at(-1);
		if (link?.oldLine !== oldToken.line || link.newLine !== newToken.line) {
			link = {
				oldLine: oldToken.line,
				newLine: newToken.line,
				sharedLength: 0,
				first: match,
				last: match,
			};
			links.push(link);
		}
		link.sharedLength += oldToken.text.length;
		link.last = match;
	}

	const isStrong = (link: Link) =>
		link.sharedLength >=
		MIN_LINK *
			Math.min(lengths.get(link.oldLine) ?? 0, lengths.get(link.newLine) ?? 0);
	// In re-wrapped text, a few words move between two related pairs of lines.
	const joins = (link: Link, other: Link | undefined) =>
		other !== undefined && sharesLine(link, other) && isStrong(other);
	const groups: Link[] = [];
	for (const [index, link] of links.entries()) {
		const isBridge =
			joins(link, links[index - 1]) && joins(link, links[index + 1]);
		if (!isStrong(link) && !isBridge) continue;
		const group = groups.at(-1);
		if (group && sharesLine(group, link)) {
			groups[groups.length - 1] = { ...link, first: group.first };
		} else {
			groups.push(link);
		}
	}
	return groups.map(({ first, last }) => ({
		oldTokens: wholeLines(oldTokens, first.oldIndex, last.oldIndex),
		newTokens: wholeLines(newTokens, first.newIndex, last.newIndex),
	}));
}

/** The next token on the same line. */
function nextOnLine(
	tokens: readonly Token[],
	index: number,
): Token | undefined {
	const next = tokens[index + 1];
	return next?.line === tokens[index]?.line ? next : undefined;
}

/** The space from a token to the next one, or to the end of the line. */
function spaceAfter(token: Token, next: Token | undefined): TextRange {
	return {
		start: token.end,
		end: next?.start ?? lineText(token.line).length,
	};
}

/** Mark changed space and the tokens not kept, joined across their space. */
function markTokens(
	tokens: readonly Token[],
	kept: ReadonlySet<Token>,
	changedSpace: ReadonlyMap<Token, TextRange>,
	changes: WordChanges,
): void {
	const mark = (line: DiffLine, range: TextRange) => {
		const ranges = changes.get(line);
		if (ranges) ranges.push(range);
		else changes.set(line, [range]);
	};
	let line: DiffLine | null = null;
	let open: TextRange | null = null;
	for (const token of tokens) {
		if (token.line !== line) open = null;
		line = token.line;
		if (kept.has(token)) {
			open = null;
			const space = changedSpace.get(token);
			if (space && space.start < space.end) mark(line, space);
		} else if (open) {
			open.end = token.end;
		} else {
			open = { start: token.start, end: token.end };
			mark(line, open);
		}
	}
}

/**
 * Mark what differs in a group of related lines. A new line inside a line that
 * was split is marked in full; a new line next to an edited line is not.
 */
function markGroup(
	{ oldTokens, newTokens }: LineGroup,
	changes: WordChanges,
): void {
	// Match again: in the full block, other lines can take tokens of this group.
	const matches = matchTokens(oldTokens, newTokens);
	const kept = new Set<Token>();
	const changedSpace = new Map<Token, TextRange>();
	for (const [index, { oldIndex, newIndex }] of matches.entries()) {
		const oldToken = oldTokens[oldIndex];
		const newToken = newTokens[newIndex];
		if (!oldToken || !newToken) continue;
		kept.add(oldToken).add(newToken);

		const oldNext = nextOnLine(oldTokens, oldIndex);
		const newNext = nextOnLine(newTokens, newIndex);
		const next = matches[index + 1];
		const sameNeighbour =
			oldNext && newNext
				? next?.oldIndex === oldIndex + 1 && next.newIndex === newIndex + 1
				: !oldNext && !newNext;
		if (!sameNeighbour) continue;
		const oldSpace = spaceAfter(oldToken, oldNext);
		const newSpace = spaceAfter(newToken, newNext);
		if (
			oldToken.line.text.slice(oldSpace.start, oldSpace.end) !==
			newToken.line.text.slice(newSpace.start, newSpace.end)
		) {
			changedSpace.set(oldToken, oldSpace).set(newToken, newSpace);
		}
	}
	const total = textLength(oldTokens) + textLength(newTokens);
	if (textLength([...kept]) < MIN_SIMILARITY * total) return;
	markTokens(oldTokens, kept, changedSpace, changes);
	markTokens(newTokens, kept, changedSpace, changes);
}

function markBlock(
	oldTokens: readonly Token[],
	newTokens: readonly Token[],
	changes: WordChanges,
): void {
	for (const group of relatedLines(oldTokens, newTokens)) {
		markGroup(group, changes);
	}
}

/**
 * The changed words of each edited line in a hunk. A removed block is compared
 * with the added block after it as one text, so code that was split, joined, or
 * re-wrapped is not a change. Lines without an entry are context, pure
 * additions or deletions, rewrites, or changes of indentation only.
 */
export function hunkWordChanges(
	lines: readonly DiffLine[],
): ReadonlyMap<DiffLine, readonly TextRange[]> {
	const changes: WordChanges = new Map();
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

		const removed = lines.slice(removedStart, addedStart).map(tokenize);
		const added = lines.slice(addedStart, index).map(tokenize);
		const oldTokens = removed.flat();
		const newTokens = added.flat();
		if (oldTokens.length * newTokens.length <= MAX_BLOCK_TOKEN_PAIRS) {
			markBlock(oldTokens, newTokens, changes);
		} else if (removed.length === added.length) {
			// Too large to compare as one text, but likely the same edit per line.
			for (const [row, oldLine] of removed.entries()) {
				const newLine = added[row] ?? [];
				if (oldLine.length * newLine.length <= MAX_LINE_TOKEN_PAIRS) {
					markBlock(oldLine, newLine, changes);
				}
			}
		}
	}
	return changes;
}
