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

test("leaves a block with nothing in common unmarked", () => {
	expect(
		changedText(
			'-log("saving the draft");',
			"-await store.flush();",
			"-return true;",
			"+const total = items.length;",
			"+for (const item of items) visit(item);",
		),
	).toEqual([[], [], [], [], []]);
});

test("ignores line breaks and indentation", () => {
	const marker = "\n\\ No newline at end of file";
	expect(changedText(`-end();${marker}`, "+end();")).toEqual([[], []]);
	expect(changedText("-end();\r", "+end();")).toEqual([[], []]);
	expect(changedText("-  start();", "+    start();")).toEqual([[], []]);
	expect(
		changedText(
			"-start();",
			"-finish(1);",
			"+if (ready) {",
			"+  start();",
			"+  finish(2);",
			"+}",
		),
	).toEqual([[], ["1"], [], [], ["2"], []]);
});

test("marks changed space inside and after a line", () => {
	expect(changedText('-say("a b");', '+say("a  b");')).toEqual([[" "], ["  "]]);
	expect(changedText("-end();  ", "+end();")).toEqual([["  "], []]);
});

test("ignores words that moved to another line of re-wrapped text", () => {
	expect(
		changedText(
			"-The panel shows every saved item in the order",
			"-they were added, and hides the empty groups.",
			"+The panel shows every saved item",
			"+in the order they were first added, and hides",
			"+the empty groups.",
		),
	).toEqual([[], [], [], ["first"], []]);
});

test("does not lose a symbol to an unrelated line", () => {
	expect(
		changedText(
			"-const host = context.oldHost;",
			"-if (!host)",
			'-  throw new Error("This command needs a host");',
			"+const host = context.newHost;",
		),
	).toEqual([["oldHost"], [], [], ["newHost"]]);
});

test("compares a very large block line by line or not at all", () => {
	const block = Array.from({ length: 2_000 }, (_, index) => index);
	const removed = block.map((index) => `-const value${index} = before;`);
	const added = block.map((index) => `+const value${index} = after;`);
	const changes = changedText(...removed, ...added);
	expect(changes[1_999]).toEqual(["before"]);
	expect(changes[3_999]).toEqual(["after"]);
	expect(changedText(...removed, "+start();", ...added).flat()).toEqual([]);
});

test("skips oversized lines", () => {
	const minified = (word: string) =>
		Array.from({ length: 2_000 }, (_, index) => `${word}${index};x`).join(";");
	expect(changedText(`-${minified("a")}`, `+${minified("b")}`)).toEqual([
		[],
		[],
	]);
});

const longReturn =
	"return { save: panel.canSave(item) ? save : null, share: panel.canShare ? share : null, copy: panel.canCopy ? copy : null };";

test("marks only the new entry when one line is split into many", () => {
	expect(
		changedText(
			`-  ${longReturn}`,
			"+",
			"+  const pin = {",
			'+    id: "pin",',
			'+    label: item.pinned ? "Unpin" : "Pin",',
			"+    onPress: () => void panel.pin(item, !item.pinned),",
			"+  };",
			"+",
			"+  return {",
			"+    save: panel.canSave(item) ? save : null,",
			"+    share: panel.canShare ? share : null,",
			"+    copy: panel.canCopy ? copy : null,",
			"+    pin: panel.canPin(item) ? pin : null",
			"+  };",
		),
	).toEqual([
		[],
		[],
		[],
		[],
		[],
		[],
		[],
		[],
		[],
		[],
		[],
		[","],
		["pin: panel.canPin(item) ? pin : null"],
		[],
	]);
});

test("marks only the lost entry when many lines are joined into one", () => {
	expect(
		changedText(
			"-  return {",
			"-    save: panel.canSave(item) ? save : null,",
			"-    share: panel.canShare ? share : null,",
			"-    copy: panel.canCopy ? copy : null,",
			"-    pin: panel.canPin(item) ? pin : null",
			"-  };",
			`+  ${longReturn}`,
		),
	).toEqual([
		[],
		[],
		[],
		[","],
		["pin: panel.canPin(item) ? pin : null"],
		[],
		[],
	]);
});
