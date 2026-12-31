import { expect, test } from "bun:test";
import {
	diffContextGaps,
	revealedContextLines,
} from "../../../shared/diff-context";
import { parseFileDiff } from "../../../shared/diff-parse";
import type { LineRange } from "./schema";
import { stepFiles } from "./step-lines";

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
