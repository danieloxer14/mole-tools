import { expect, test } from "bun:test";
import { createOrderReader } from "./run-order";
import type { CodeBlock } from "./schema";

const block = (
	kind: CodeBlock["kind"],
	startLine: number,
	endLine: number,
	runsAgain = false,
): CodeBlock => ({ path: "a.ts", kind, startLine, endLine, runsAgain });

test("knows the order of two lines only when the code shows it", () => {
	const runsBefore = createOrderReader([
		block("function", 1, 11),
		block("loop", 4, 7),
		block("function", 8, 10),
		block("function", 12, 15, true),
	]);
	const order = (first: number, second: number, path = "a.ts") =>
		runsBefore({ path, line: first }, { path, line: second });
	expect(order(2, 3)).toBe(true);
	expect(order(5, 3)).toBe(false);
	// A loop goes round, a callback runs later, and a hook runs again.
	expect(order(6, 5)).toBeNull();
	expect(order(9, 3)).toBeNull();
	expect(order(14, 13)).toBeNull();
	expect(order(2, 3, "other.ts")).toBeNull();
});
