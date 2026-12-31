import { describe, expect, test } from "bun:test";
import {
	CONTEXT_CHUNK_SIZE,
	diffContextGaps,
	gapLineCount,
	hiddenContextRange,
	revealedContextLines,
	splitSourceLines,
} from "./diff-context";
import type { DiffHunk, DiffLine } from "./diff-parse";

function hunk(
	oldStart: number,
	oldLines: number,
	newStart: number,
	newLines: number,
): DiffHunk {
	return {
		header: `@@ -${oldStart},${oldLines} +${newStart},${newLines} @@`,
		oldStart,
		oldLines,
		newStart,
		newLines,
		lines: [],
	};
}

const context = (oldLine: number, newLine: number): DiffLine => ({
	kind: "context",
	oldLine,
	newLine,
	text: `line ${newLine}`,
});

test("omits a head gap when the first hunk starts at line one", () => {
	expect(diffContextGaps([hunk(1, 2, 1, 2)], 5)).toEqual([
		{
			id: "tail",
			position: "tail",
			oldStart: 3,
			oldEnd: 5,
			newStart: 3,
			newEnd: 5,
			diffLines: [],
		},
	]);
});

test("omits a tail gap when the last hunk reaches EOF", () => {
	expect(diffContextGaps([hunk(4, 2, 4, 2)], 5)).toEqual([
		{
			id: "head",
			position: "head",
			oldStart: 1,
			oldEnd: 3,
			newStart: 1,
			newEnd: 3,
			diffLines: [],
		},
	]);
});

test("derives head and tail gaps around a single hunk", () => {
	expect(diffContextGaps([hunk(4, 2, 4, 2)], 8)).toEqual([
		{
			id: "head",
			position: "head",
			oldStart: 1,
			oldEnd: 3,
			newStart: 1,
			newEnd: 3,
			diffLines: [],
		},
		{
			id: "tail",
			position: "tail",
			oldStart: 6,
			oldEnd: 8,
			newStart: 6,
			newEnd: 8,
			diffLines: [],
		},
	]);
});

test("does not create an inter-hunk gap for adjacent hunks", () => {
	expect(diffContextGaps([hunk(4, 2, 4, 2), hunk(6, 1, 6, 1)], 7)).toEqual([
		{
			id: "head",
			position: "head",
			oldStart: 1,
			oldEnd: 3,
			newStart: 1,
			newEnd: 3,
			diffLines: [],
		},
		{
			id: "tail",
			position: "tail",
			oldStart: 7,
			oldEnd: 7,
			newStart: 7,
			newEnd: 7,
			diffLines: [],
		},
	]);
});
test("head chunks grow backward to the file boundary", () => {
	const [head] = diffContextGaps([hunk(31, 1, 31, 1)], 31);
	expect(head).toBeDefined();
	if (!head) throw new Error("Expected head gap");
	const source = Array.from({ length: 31 }, (_, index) => `line ${index + 1}`);

	expect(revealedContextLines(head, source, CONTEXT_CHUNK_SIZE)).toEqual([
		context(11, 11),
		context(12, 12),
		context(13, 13),
		context(14, 14),
		context(15, 15),
		context(16, 16),
		context(17, 17),
		context(18, 18),
		context(19, 19),
		context(20, 20),
		context(21, 21),
		context(22, 22),
		context(23, 23),
		context(24, 24),
		context(25, 25),
		context(26, 26),
		context(27, 27),
		context(28, 28),
		context(29, 29),
		context(30, 30),
	]);
	expect(hiddenContextRange(head, CONTEXT_CHUNK_SIZE)).toEqual({
		startLine: 1,
		endLine: 10,
		changes: 0,
	});
	expect(revealedContextLines(head, source, 30)?.at(0)).toEqual(context(1, 1));
	expect(hiddenContextRange(head, 30)).toBeNull();
});
test("tail chunks grow forward from the last hunk", () => {
	const [tail] = diffContextGaps([hunk(1, 1, 1, 1)], 31);
	expect(tail).toBeDefined();
	if (!tail) throw new Error("Expected tail gap");
	const source = Array.from({ length: 31 }, (_, index) => `line ${index + 1}`);

	expect(revealedContextLines(tail, source, CONTEXT_CHUNK_SIZE)?.at(0)).toEqual(
		context(2, 2),
	);
	expect(
		revealedContextLines(tail, source, CONTEXT_CHUNK_SIZE)?.at(-1),
	).toEqual(context(21, 21));
	expect(hiddenContextRange(tail, CONTEXT_CHUNK_SIZE)).toEqual({
		startLine: 22,
		endLine: 31,
		changes: 0,
	});
});

test("Expand all preserves both coordinates after a net line offset", () => {
	const [between] = diffContextGaps([hunk(1, 1, 1, 3), hunk(8, 1, 10, 1)], 12);
	expect(between).toEqual({
		id: "between-0-1",
		position: "between",
		oldStart: 2,
		oldEnd: 7,
		newStart: 4,
		newEnd: 9,
		diffLines: [],
	});
	if (!between) throw new Error("Expected inter-hunk gap");
	const source = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`);
	expect(revealedContextLines(between, source, 999)).toEqual([
		context(2, 4),
		context(3, 5),
		context(4, 6),
		context(5, 7),
		context(6, 8),
		context(7, 9),
	]);
});

test("does not number a terminal newline as an empty source line", () => {
	expect(splitSourceLines("one\ntwo\n")).toEqual(["one", "two"]);
	expect(splitSourceLines("one\n\n")).toEqual(["one", ""]);
});

describe("the gaps around a part of a diff", () => {
	// Old lines 3 and 4 become new lines 3 to 5. The file has 8 new lines.
	const del = (oldLine: number): DiffLine => ({
		kind: "del",
		oldLine,
		newLine: null,
		text: `old ${oldLine}`,
	});
	const add = (newLine: number): DiffLine => ({
		kind: "add",
		oldLine: null,
		newLine,
		text: `line ${newLine}`,
	});
	const full: DiffHunk = {
		...hunk(2, 4, 2, 5),
		lines: [
			context(2, 2),
			del(3),
			del(4),
			add(3),
			add(4),
			add(5),
			context(5, 6),
		],
	};
	const source = Array.from({ length: 8 }, (_, index) => `line ${index + 1}`);
	// The part has only new line 4.
	const part: DiffHunk = { ...hunk(4, 0, 4, 1), lines: [add(4)] };

	test("have every other line of the file, and keep changed lines as changed", () => {
		const [head, tail] = diffContextGaps([full], 8, [part]);
		if (!head || !tail) throw new Error("Expected two gaps");
		expect(revealedContextLines(head, source, 99)).toEqual([
			context(1, 1),
			context(2, 2),
			del(3),
			del(4),
			add(3),
		]);
		expect(revealedContextLines(tail, source, 99)).toEqual([
			add(5),
			context(5, 6),
			context(6, 7),
			context(7, 8),
		]);
		expect(revealedContextLines(head, source, 2)).toEqual([del(4), add(3)]);
		expect(hiddenContextRange(head, 2)).toEqual({
			startLine: 1,
			endLine: 2,
			changes: 1,
		});
	});

	test("need the source only for lines that the diff does not have", () => {
		const parts = [
			{ ...hunk(3, 1, 2, 0), lines: [del(3)] },
			{ ...hunk(4, 0, 3, 3), lines: [add(3), add(4), add(5)] },
		];
		const between = diffContextGaps([full], null, parts).find(
			({ position }) => position === "between",
		);
		if (!between) throw new Error("Expected a gap");
		expect(gapLineCount(between)).toBe(1);
		expect(revealedContextLines(between, null, 1)).toEqual([del(4)]);
		expect(hiddenContextRange(between, 0)).toEqual({
			startLine: 4,
			endLine: 4,
			changes: 1,
		});
		const [head] = diffContextGaps([full], null, [part]);
		expect(head && revealedContextLines(head, null, 99)).toBeNull();
	});

	test("end with the diff of a file that is all new or all removed", () => {
		const removed: DiffHunk = {
			...hunk(1, 3, 0, 0),
			lines: [del(1), del(2), del(3)],
		};
		const only = { ...hunk(2, 1, 0, 0), lines: [del(2)] };
		const gaps = diffContextGaps([removed], null, [only]);
		expect(gaps.map((gap) => revealedContextLines(gap, null, 99))).toEqual([
			[del(1)],
			[del(3)],
		]);
	});
});
