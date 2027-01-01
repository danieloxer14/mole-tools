import { describe, expect, test } from "bun:test";
import {
	diffContextGaps,
	revealedContextLines,
} from "../../../shared/diff-context";
import { parseFileDiff } from "../../../shared/diff-parse";
import type { LineRange } from "./schema";
import { stepFiles, withMoreLines } from "./step-lines";

const body = [
	" c1",
	"-old a",
	"-old b",
	"-old c",
	"-old d",
	"+new a",
	"+new b",
	...Array.from({ length: 9 }, (_, index) => ` c${index + 2}`),
	"+end",
];
const diff = parseFileDiff({
	path: "x.ts",
	statOnly: false,
	patch: `diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1,14 +1,13 @@ function run() {\n${body.join("\n")}`,
	insertions: 3,
	deletions: 4,
});
const range = (
	side: LineRange["side"],
	startLine: number,
	endLine = startLine,
): LineRange => ({ path: "x.ts", side, startLine, endLine });
const filesOf = (...ranges: LineRange[]) => stepFiles({ ranges }, [diff]);
const parts = (...ranges: LineRange[]) =>
	filesOf(...ranges).flatMap((file) =>
		file.parts.map(({ lines }) => lines.map(({ text }) => text)),
	);

test("a step shows its own lines and the unchanged lines near them", () => {
	expect(parts(range("new", 13))).toEqual([["c8", "c9", "c10", "end"]]);
	// The four lines between them are of another step.
	expect(parts(range("old", 2), range("new", 3))).toEqual([
		["c1", "old a"],
		["new b", "c2", "c3", "c4"],
	]);
});

test("a few lines between two parts are shown", () => {
	expect(parts(range("new", 3), range("new", 13))).toEqual([
		["new b", ...Array.from({ length: 9 }, (_, i) => `c${i + 2}`), "end"],
	]);
	// Also when they are of another step.
	expect(parts(range("old", 2), range("old", 5))).toEqual([
		["c1", "old a", "old b", "old c", "old d", "new a", "new b", "c2"],
	]);
});

test("a part has its own hunk header, and the step its own counts", () => {
	const [file] = filesOf(range("new", 3));
	expect(file).toMatchObject({ file: diff, insertions: 1, deletions: 0 });
	expect(file?.parts[0]).toMatchObject({
		header: "@@ -6,3 +3,4 @@ function run() {",
		oldStart: 6,
		oldLines: 3,
		newStart: 3,
		newLines: 4,
	});
});

test("the parts and the gaps around them are the full diff, in order", () => {
	const source = [
		...diff.hunks.flatMap(({ lines }) =>
			lines.flatMap(({ kind, text }) => (kind === "del" ? [] : [text])),
		),
		"after",
	];
	for (const ranges of [
		[range("old", 2), range("new", 3)],
		[range("new", 3)],
		[range("new", 2)],
		[range("old", 3), range("new", 13)],
	]) {
		const own = filesOf(...ranges)[0]?.parts ?? [];
		const gaps = diffContextGaps(diff.hunks, source.length, own);
		const rows = (id: string) => {
			const gap = gaps.find((each) => each.id === id);
			return gap ? (revealedContextLines(gap, source, 99) ?? []) : [];
		};
		const all = [
			...own.flatMap(({ lines }, index) => [
				...rows(index === 0 ? "head" : `between-${index - 1}-${index}`),
				...lines,
			]),
			...rows("tail"),
		];
		expect(all.map(({ kind, text }) => `${kind} ${text}`)).toEqual([
			...(diff.hunks[0]?.lines ?? []).map(
				({ kind, text }) => `${kind} ${text}`,
			),
			"context after",
		]);
	}
});

test("a part of a new file has the header of a new file", () => {
	const added = parseFileDiff({
		path: "new.ts",
		statOnly: false,
		patch:
			"diff --git a/new.ts b/new.ts\n--- /dev/null\n+++ b/new.ts\n@@ -0,0 +1,2 @@\n+a\n+b",
		insertions: 2,
		deletions: 0,
	});
	const headers = [1, 2].map((line) => {
		const ranges = [{ ...range("new", line), path: "new.ts" }];
		return stepFiles({ ranges }, [added])[0]?.parts[0]?.header;
	});
	expect(headers).toEqual(["@@ -0,0 +1,1 @@", "@@ -0,0 +2,1 @@"]);
});

describe("more lines of a file", () => {
	const source = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
	const file = parseFileDiff({
		path: "a.ts",
		statOnly: false,
		patch:
			"diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -9,2 +9,2 @@\n line 9\n-old\n+line 10",
		insertions: 1,
		deletions: 1,
	});
	const own = { file, parts: file.hunks };
	const linesOf = (parts: readonly { lines: readonly { text: string }[] }[]) =>
		parts.map(({ lines }) => lines.map(({ text }) => text));

	test("an unchanged line gets a part with the lines around it", () => {
		const { parts } = withMoreLines(own, source.join("\n"), [2], []);
		expect(linesOf(parts)).toEqual([
			["line 1", "line 2", "line 3", "line 4", "line 5"],
			["line 9", "old", "line 10"],
		]);
		expect(parts[1]?.header).toBe("@@ -9,2 +9,2 @@");
	});

	test("a range starts its own part, and no line is there two times", () => {
		const range = { startLine: 11, endLine: 12 };
		const { parts, starts } = withMoreLines(
			own,
			source.join("\n"),
			[],
			[range],
		);
		expect(linesOf(parts)).toEqual([
			["line 9", "old", "line 10"],
			["line 11", "line 12"],
		]);
		expect(parts.map((part) => starts.get(part))).toEqual([undefined, range]);
		const shown = withMoreLines(
			own,
			source.join("\n"),
			[],
			[{ startLine: 10, endLine: 10 }],
		);
		expect(shown.parts).toBe(own.parts);
		expect(shown.starts.size).toBe(0);
	});
});
