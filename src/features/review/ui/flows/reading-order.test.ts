import { expect, test } from "bun:test";
import { readingOrder } from "./reading-order";

const step = (id: string, needs: string[] = []) => ({ id, needs });

test("follows a chain from the caller, also when the agent wrote it in another order", () => {
	expect(
		readingOrder([
			step("send"),
			step("alone"),
			step("press", ["check"]),
			step("check", ["send"]),
		]),
	).toEqual(["alone", "press", "check", "send"]);
});

test("reads the short chain first, so the long one is not cut", () => {
	expect(
		readingOrder([
			step("start", ["long", "type"]),
			step("long", ["deep"]),
			step("deep"),
			step("type"),
		]),
	).toEqual(["start", "type", "long", "deep"]);
});

test("has each step once, with a circle, a shared step and a link to a step of another list", () => {
	const order = readingOrder([
		step("a", ["b", "elsewhere"]),
		step("b", ["a", "shared"]),
		step("c", ["shared"]),
		step("shared"),
	]);
	expect(order.toSorted()).toEqual(["a", "b", "c", "shared"]);
	expect(order.indexOf("a") + 1).toBe(order.indexOf("b"));
});
