import { expect, test } from "bun:test";
import { parseFileDiff } from "../../../shared/diff-parse";
import { badLines, type ProposedStep, toSteps } from "./coverage";
import type { LineRange } from "./schema";

const file = (path: string, patch: string | null) =>
	parseFileDiff({
		path,
		statOnly: false,
		patch:
			patch &&
			`diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${patch}`,
		insertions: 0,
		deletions: 0,
	});
const range = (
	side: LineRange["side"],
	startLine: number,
	endLine = startLine,
): LineRange => ({ path: "a.ts", side, startLine, endLine });
const step = (title: string, ...ranges: LineRange[]): ProposedStep => ({
	source: "agent",
	title,
	ranges,
});
const split = (steps: ProposedStep[], patch: string) =>
	toSteps(steps, [file("a.ts", patch)], () => false);

const DIFF = [
	file("a.ts", "@@ -1,3 +1,4 @@\n one\n+2\n+2.5\n two\n-three"),
	file("app.lock", "@@ -1 +1 @@\n-1\n+2"),
	{ ...file("logo.png", null), binary: true },
];
const STEPS = toSteps(
	[
		// Too wide, so it has an unchanged line. Then a line that is not changed.
		step("First", range("new", 1, 2), range("new", 4)),
		// The first step has this line already.
		step("Late", range("new", 2)),
		step("Second", range("new", 2, 3)),
	],
	DIFF,
	(path) => path.endsWith(".lock"),
);

test("puts each changed line in one step, and the rest in Other changes", () => {
	expect(STEPS.map(({ id, title, ranges }) => [id, title, ranges])).toEqual([
		["s1", "First", [range("new", 2)]],
		["s2", "Second", [range("new", 3)]],
		["s3", "Other changes", [range("old", 3)]],
	]);
	expect(STEPS.at(-1)).toMatchObject({
		source: "rest",
		files: [
			{ path: "app.lock", reason: "ignored" },
			{ path: "logo.png", reason: "binary" },
		],
	});
	expect(badLines(STEPS, DIFF)).toEqual([]);
});

test("gives a few left-out lines to the step beside them, but not many", () => {
	const count = (patch: string) =>
		split([step("First", range("new", 1))], patch).length;
	expect(count("@@ -0,0 +1,4 @@\n+a\n+b\n+c\n+d")).toBe(1);
	expect(count("@@ -0,0 +1,5 @@\n+a\n+b\n+c\n+d\n+e")).toBe(2);
});

test("gives a blank line and a deleted line to the step beside them", () => {
	const steps = split(
		[step("First", range("new", 1), range("new", 3))],
		"@@ -1,3 +1,5 @@\n-old\n+new\n+\n+more\n one\n-gone\n+\n two",
	);
	// The second block has no step, so its lines stay in Other changes.
	expect(steps.map(({ ranges }) => ranges)).toEqual([
		[range("new", 1, 3), range("old", 1)],
		[range("new", 5), range("old", 3)],
	]);
});

test("finds a line that is in no step, in two steps, or not in the diff", () => {
	const [first, second, rest] = STEPS;
	if (!first || !second || !rest) throw new Error("Expected three steps");
	const bad = (...steps: typeof STEPS) =>
		badLines([...steps, { ...rest, ranges: [] }], DIFF).length;
	expect(bad(first, second)).toBe(1);
	expect(bad(first, first, second)).toBe(2);
	expect(bad(first, { ...second, ranges: [range("new", 3, 4)] })).toBe(2);
});
