import { describe, expect, test } from "bun:test";
import { flowPaths, groupFlows, mergedOrder, pathColumns } from "./groups";
import type { FlowView, StepView } from "./model";

/** A flow through steps with one letter or digit, such as "1345". */
const flow = (id: string, stops: string, name = `Flow ${id}`): FlowView => ({
	id,
	name,
	stops: [...stops].map((stepId, index) => ({
		stepId,
		note: `${id} at ${stepId}`,
		way: null,
		arrival: index === 0 ? null : "call",
	})),
	stepIds: [...new Set(stops)],
});
const READING_ORDER = [..."123456789"];
const steps = READING_ORDER.map((id) => ({ id }) as StepView);
const group = (...flows: FlowView[]) => groupFlows({ flows, steps });
const order = (...stops: string[]) =>
	mergedOrder(
		stops.map((each, index) => flow(`f${index}`, each)),
		READING_ORDER,
	).join("");
/** Each line with the flows that take it, such as "1-3 a". */
const pathsOf = (...flows: FlowView[]) => {
	const [tab] = group(...flows);
	if (!tab?.members) throw new Error("No group");
	const names = (list: readonly FlowView[]) =>
		list.map(({ id }) => id).join("");
	const { steps, links } = flowPaths(tab);
	return {
		links: links.map(({ from, to, flows }) => `${from}-${to} ${names(flows)}`),
		returning: steps.flatMap(({ id, returning }) =>
			returning.length > 0 ? [`${id} ${names(returning)}`] : [],
		),
		goingBack: steps.flatMap(({ id, goingBack }) =>
			goingBack.length > 0 ? [`${id} ${names(goingBack)}`] : [],
		),
	};
};

describe("the tabs", () => {
	test("flows that share half of the shorter one, and two steps, are one tab", () => {
		const [a, b, c] = [flow("a", "1345"), flow("b", "1245"), flow("c", "6789")];
		const tabs = group(a, c, b);
		expect(tabs).toHaveLength(2);
		expect(tabs[0]?.members).toEqual([a, b]);
		expect(tabs[0]?.stepIds).toEqual([..."12345"]);
		expect(tabs[1]).toBe(c);
	});

	test("one shared step is not enough, also when it is half of a flow", () => {
		const flows = [flow("a", "12"), flow("b", "1345")];
		expect(group(...flows)).toEqual(flows);
	});

	test("less than half is not enough", () => {
		const flows = [flow("a", "12345"), flow("b", "12678")];
		expect(group(...flows)).toEqual(flows);
	});

	test("two flows with nothing in common join through a third one", () => {
		const tabs = group(flow("a", "123"), flow("b", "567"), flow("c", "2356"));
		expect(tabs.map(({ members }) => members?.map(({ id }) => id))).toEqual([
			["a", "b", "c"],
		]);
	});

	test("one flow stays as it is", () => {
		const only = flow("a", "1213");
		expect(group(only)).toEqual([only]);
		expect(group()).toEqual([]);
	});

	test("the name is of the flow that shares the most steps", () => {
		const [tab] = group(
			flow("a", "129", "Edge"),
			flow("b", "12345", "Middle"),
			flow("c", "3456", "End"),
		);
		expect(tab?.name).toBe("Middle");
	});
});

describe("the order", () => {
	test("has the branches after the step where they start, and before the merge", () => {
		expect(order("1345", "1245")).toBe("12345");
	});

	test("ends a branch before the next one starts", () => {
		expect(order("1248", "1358")).toBe("124358");
	});

	test("has the branch of more flows first", () => {
		expect(order("124", "134", "134")).toBe("1324");
	});

	test("has a step one time when a flow returns to it", () => {
		expect(order("12131", "1213")).toBe("123");
	});

	test("has a flow inside another one in its place", () => {
		expect(order("12345", "234")).toBe("12345");
	});

	test("follows most flows when two orders are opposite", () => {
		expect(order("321", "123", "123")).toBe("123");
	});

	test("follows the first flow when the votes are equal", () => {
		expect(order("21", "12")).toBe("21");
		expect(order("12", "21")).toBe("12");
	});

	test("has every step when the flows go around in a circle", () => {
		expect([...order("12", "23", "31")].sort().join("")).toBe("123");
	});

	test("does not change with the order of equal flows", () => {
		expect(order("1245", "1345")).toBe(order("1345", "1245"));
	});
});

test("steps that flows take side by side are in one column", () => {
	const [tab] = group(flow("a", "1345"), flow("b", "1245"));
	if (!tab) throw new Error("No tab");
	const { of, count } = pathColumns(tab);
	expect([...of]).toEqual([
		["1", 0],
		["2", 1],
		["3", 1],
		["4", 2],
		["5", 3],
	]);
	expect(count).toBe(4);
});

describe("the branches", () => {
	test("say which flows take them", () => {
		expect(pathsOf(flow("a", "1345"), flow("b", "1245"))).toEqual({
			links: ["1-3 a", "3-4 a", "4-5 ab", "1-2 b", "2-4 b"],
			returning: [],
			goingBack: [],
		});
	});

	test("have no line for a return, and mark the step", () => {
		const { links, returning } = pathsOf(flow("a", "12123"), flow("b", "123"));
		expect(links).toEqual(["1-2 ab", "2-3 ab"]);
		expect(returning).toEqual(["1 a", "2 a"]);
	});

	test("mark the step where a flow goes against the order", () => {
		const { links, goingBack } = pathsOf(
			flow("a", "123"),
			flow("b", "123"),
			flow("c", "312"),
		);
		expect(links).toEqual(["1-2 abc", "2-3 ab"]);
		expect(goingBack).toEqual(["3 c"]);
	});
});
