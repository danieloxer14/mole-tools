import { expect, test } from "bun:test";
import { arrivals, joinLinks, showsWay, testHosts } from "./links";
import type { AiLink, CodeLink, FlowStop, StepLinkKind } from "./schema";

const code = (
	from: string,
	to: string,
	kind: StepLinkKind = "calls",
	line = 3,
): CodeLink => ({
	from,
	to,
	kind,
	source: "code",
	proof: {
		name: "run",
		from: { path: "x.ts", line },
		to: { path: "y.ts", line: 1 },
		places: 1,
		marks: [],
	},
});
const ai = (from: string, to: string): AiLink => ({
	from,
	to,
	kind: "tests",
	source: "ai",
	line: null,
});
const stops = (...steps: string[]): FlowStop[] =>
	steps.map((step) => ({ step, note: "Something happens", way: null }));

test("a link of the code replaces the one of the agent", () => {
	expect(joinLinks([code("t", "a", "tests")], [ai("t", "a")])).toEqual([
		code("t", "a", "tests"),
	]);
	expect(joinLinks([code("a", "t")], [ai("t", "a")])).toHaveLength(2);
});

test("a test belongs to the first code that it tests, and not to another test", () => {
	const links = [ai("t2", "t1"), ai("t1", "a"), ai("t1", "b")];
	expect([...testHosts(links)]).toEqual([["t1", "a"]]);
});

test("an arrow is solid only for a call with one target, or the return from it", () => {
	expect(arrivals(stops("a", "b", "a"), [code("a", "b")])).toEqual([
		null,
		"code",
		"code",
	]);
	// The flow did not come from b, so this is not a return.
	expect(arrivals(stops("a", "b"), [code("b", "a")])).toEqual([null, "ai"]);
	// The same place can call two steps.
	expect(arrivals(stops("a", "b"), [code("a", "b"), code("a", "c")])).toEqual([
		null,
		"ai",
	]);
	expect(
		arrivals(stops("a", "b"), [code("a", "b"), code("a", "c", "calls", 9)])[1],
	).toBe("code");
	expect(arrivals(stops("a", "b"), [code("a", "b", "uses")])[1]).toBe("ai");
	expect(arrivals(stops("a", "b"), [code("a", "b", "tests")])[1]).toBe("none");
});

test("a line of the agent joins two stops that no link joins", () => {
	const [first, second] = stops("a", "b");
	if (!first || !second) throw new Error("Expected two stops");
	const way = { path: "x.ts", line: 3 };
	expect(arrivals([first, { ...second, way }], [])).toEqual([null, "ai"]);
});

test("a flow can have one gap, when it has more good arrows", () => {
	const links = [code("a", "b"), code("b", "c")];
	const shows = (...steps: string[]) =>
		showsWay({ stops: stops(...steps) }, links);
	expect(shows("a", "b", "a")).toBe(true);
	expect(shows("a", "b", "c", "a")).toBe(true);
	expect(shows("a", "b", "x")).toBe(false);
	expect(shows("a", "c")).toBe(false);
	expect(shows("a", "b", "c", "a", "c", "b", "a")).toBe(false);
});
