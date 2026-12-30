import { expect, test } from "bun:test";
import type { DiffLine } from "../../../shared/diff-parse";
import { hunkWordChanges } from "./word-diff";

/** Changed text per line, from unified-diff lines ("-old", "+new", " same"). */
function changedText(...patch: string[]): string[][] {
	const lines = patch.map((line, index): DiffLine => {
		const kind = line[0] === "+" ? "add" : line[0] === "-" ? "del" : "context";
		return {
			kind,
			oldLine: kind === "add" ? null : index + 1,
			newLine: kind === "del" ? null : index + 1,
			text: line.slice(1),
		};
	});
	const changes = hunkWordChanges(lines);
	return lines.map((line) =>
		(changes.get(line) ?? []).map(({ start, end }) =>
			line.text.slice(start, end),
		),
	);
}

test("marks whole changed words and joins neighbours across spaces", () => {
	expect(
		changedText("-return getUserName(id);", "+return getUserEmail(id);"),
	).toEqual([["getUserName"], ["getUserEmail"]]);
	expect(
		changedText("-say hello big world now", "+say goodbye tiny world now"),
	).toEqual([["hello big"], ["goodbye tiny"]]);
});

test("marks only the side that gained text", () => {
	expect(changedText("-find(id, { a });", "+find(id, { a, b });")).toEqual([
		[],
		[", b"],
	]);
});

test("matches an edited line past an inserted line", () => {
	expect(
		changedText(
			"-return format(user.name);",
			"+if (!found) throw new Error();",
			"+return format(user.email);",
		),
	).toEqual([["name"], [], ["email"]]);
});

test("leaves rewrites, pure changes, and separated lines unmarked", () => {
	expect(changedText('-log("saving");', "+metrics.count += 1;")).toEqual([
		[],
		[],
	]);
	expect(changedText("+const a = 1;", " same", "-const a = 2;")).toEqual([
		[],
		[],
		[],
	]);
});

test("ignores the missing-newline marker but marks indentation", () => {
	const marker = "\n\\ No newline at end of file";
	expect(changedText(`-end();${marker}`, "+end();")).toEqual([[], []]);
	expect(changedText("-  start();", "+    start();")).toEqual([
		["  "],
		["    "],
	]);
});

test("pairs oversized blocks by position and skips oversized lines", () => {
	const block = Array.from({ length: 40 }, (_, index) => index);
	const changes = changedText(
		...block.map((index) => `-const value${index} = before;`),
		...block.map((index) => `+const value${index} = after;`),
	);
	expect(changes[39]).toEqual(["before"]);
	expect(changes[79]).toEqual(["after"]);

	const minified = (word: string) =>
		Array.from({ length: 2_000 }, (_, index) => `${word}${index};x`).join(";");
	expect(changedText(`-${minified("a")}`, `+${minified("b")}`)).toEqual([
		[],
		[],
	]);
});
