import { expect, test } from "bun:test";
import { parseFileDiff } from "../../../shared/diff-parse";
import type { FlowStep } from "./schema";
import { viewedFilesAfter } from "./viewed";

const added = (path: string) =>
	parseFileDiff({
		path,
		statOnly: false,
		patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1,2 @@\n+a\n+b`,
		insertions: 2,
		deletions: 0,
	});
const DIFF = [added("a.ts"), added("b.ts"), { ...added("c.png"), hunks: [] }];
const step = (id: string, ...places: [string, number][]): FlowStep => ({
	id,
	source: "agent",
	title: id,
	texts: null,
	ranges: places.map(([path, line]) => ({
		path,
		side: "new",
		startLine: line,
		endLine: line,
	})),
	files: [],
});
const STEPS = [
	step("s1", ["a.ts", 1]),
	step("s2", ["a.ts", 2], ["b.ts", 1]),
	{
		...step("s3", ["b.ts", 2]),
		files: [{ path: "c.png", reason: "binary" as const }],
	},
];
const after = (files: string[], viewed: string[], changed: string[]) =>
	viewedFilesAfter(
		files,
		{
			steps: STEPS,
			viewed: Object.fromEntries(viewed.map((id) => [id, "now"])),
		},
		DIFF,
		changed,
	);

test("a file is viewed only when all its steps are", () => {
	expect(after([], ["s1"], ["s1"])).toEqual([]);
	expect(after([], ["s1", "s2"], ["s2"])).toEqual(["a.ts"]);
	// Also with a file that has no lines to show.
	expect(after(["a.ts"], ["s1", "s2", "s3"], ["s3"])).toEqual([
		"a.ts",
		"b.ts",
		"c.png",
	]);
});

test("a step that is not viewed takes the mark of its files away", () => {
	expect(after(["a.ts", "b.ts"], ["s1", "s3"], ["s2"])).toEqual([]);
});

test("a mark that the user set in Code stays when a step gets its mark", () => {
	expect(after(["b.ts"], ["s1"], ["s1"])).toEqual(["b.ts"]);
	expect(after(["a.ts"], ["s1"], ["s1"])).toEqual(["a.ts"]);
});
