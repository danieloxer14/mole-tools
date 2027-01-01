import { expect, test } from "bun:test";
import { parseFileDiff } from "../../../shared/diff-parse";
import type { FlowStep } from "../flows/schema";
import type { ImportanceFile } from "../importance";
import { type CodeRange, DiffFacts, wasShown } from "./facts";

/** A renamed file with two changes, and a lock file. */
const DIFF = [
	parseFileDiff({
		path: "src/cart.ts",
		oldPath: "src/basket.ts",
		statOnly: false,
		insertions: 3,
		deletions: 2,
		patch: [
			"@@ -1,3 +1,4 @@",
			" one",
			"-old two",
			"+new two",
			"+new three",
			" four",
			"@@ -10,2 +11,2 @@",
			"-old ten",
			"+new ten",
			" eleven",
		].join("\n"),
	}),
	parseFileDiff({
		path: "bun.lock",
		statOnly: true,
		patch: null,
		insertions: 90,
		deletions: 10,
	}),
];
const span = (
	side: "new" | "old",
	startLine: number,
	endLine: number,
	score: 1 | 2 | 3 | 4 | 5,
) => ({ side, startLine, endLine, score, reason: "Why" });
const SCORES: ImportanceFile[] = [
	{
		path: "src/cart.ts",
		spans: [span("new", 2, 3, 2), span("new", 3, 3, 5), span("old", 10, 10, 4)],
	},
];
const facts = (scores: ImportanceFile[] | null = SCORES) =>
	new DiffFacts(DIFF, (path) => path.endsWith(".lock"), scores);
const step = (ranges: FlowStep["ranges"]): FlowStep => ({
	id: "s1",
	source: "agent",
	title: "",
	texts: null,
	ranges,
	files: [],
});

test("the size has the changed lines of files that are not ignored", () => {
	expect(facts().size()).toEqual({
		changed_lines: 5,
		changed_files: 1,
		test_lines: 0,
		ignored_files: 1,
		ignored_lines: 100,
	});
});

test("a file has its highest score, and its lines on both sides with the new name", () => {
	expect(facts().file("src/cart.ts")).toEqual({
		file: "src/cart.ts",
		changed_lines: 5,
		importance: 5,
		ranges: [
			["src/cart.ts", "old", 2, 2, null],
			["src/cart.ts", "old", 10, 10, 4],
			["src/cart.ts", "new", 2, 2, 2],
			["src/cart.ts", "new", 3, 3, 5],
			["src/cart.ts", "new", 11, 11, null],
		],
	});
	expect(facts(null).file("src/cart.ts")).toMatchObject({
		importance: null,
		ranges: [
			["src/cart.ts", "old", 2, 2, null],
			["src/cart.ts", "old", 10, 10, null],
			["src/cart.ts", "new", 2, 3, null],
			["src/cart.ts", "new", 11, 11, null],
		],
	});
	expect(facts().file("bun.lock")).toMatchObject({ changed_lines: 0 });
});

test("a step has only its own lines, also the deleted ones of a renamed file", () => {
	expect(
		facts().step(
			step([
				{ path: "src/cart.ts", side: "new", startLine: 2, endLine: 2 },
				{ path: "src/basket.ts", side: "old", startLine: 10, endLine: 10 },
			]),
		),
	).toMatchObject({
		file: "src/cart.ts",
		files: ["src/cart.ts"],
		changed_lines: 2,
		importance: 4,
	});
});

test("old and new lines with one number are different lines", () => {
	const ranges: CodeRange[] = [["src/cart.ts", "new", 2, 2, null]];
	const opened = { files: new Set(["src/cart.ts"]), ranges };
	const files = ["src/cart.ts"];
	expect(wasShown({ files, ranges }, opened)).toBe(true);
	const old: CodeRange[] = [["src/cart.ts", "old", 2, 2, null]];
	expect(wasShown({ files, ranges: old }, opened)).toBe(false);
	// A file with no text has only its name.
	expect(wasShown({ files, ranges: [] }, opened)).toBe(true);
	expect(wasShown({ files: ["logo.png"], ranges: [] }, opened)).toBe(false);
});

test("counts important lines that were opened and done one time", () => {
	const range = (side: "new" | "old", line: number): CodeRange => [
		"src/cart.ts",
		side,
		line,
		line,
		null,
	];
	expect(
		facts().important(
			[range("new", 3), range("new", 3), range("old", 10)],
			[range("new", 3), range("new", 2)],
		),
	).toEqual({
		important_lines: 2,
		important_lines_opened: 2,
		important_lines_done: 1,
	});
	expect(facts(null).important([], []).important_lines).toBeNull();
});

test("finds the score of a comment, also on the old side of a renamed file", () => {
	expect(facts().scoreOf("src/basket.ts", "old", 9, 12)).toBe(4);
	expect(facts().scoreOf("src/cart.ts", "new", 1, 2)).toBe(2);
	expect(facts().scoreOf("src/cart.ts", "new", 40, 41)).toBeNull();
});
