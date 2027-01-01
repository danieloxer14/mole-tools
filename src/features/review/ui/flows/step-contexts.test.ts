import { expect, test } from "bun:test";
import { CONTENT, codeLink, span } from "../../../../../test/fakes/flowsPage";
import type { Flow } from "../../flows/schema";
import { buildModel } from "./model";
import { stepContexts, visitArrival, waysThrough } from "./step-contexts";

const stop = (step: string, note: string, line?: [string, number]) => ({
	step,
	note,
	way: line ? { path: line[0], line: line[1] } : null,
});
const FLOWS: Flow[] = [
	{
		id: "ok",
		name: "Save",
		stops: [
			stop("button", "Press"),
			stop("store", "Asks"),
			stop("text", "Cleans"),
			stop("store", "Saved"),
			stop("clock", "Shows the time"),
		],
	},
	{
		id: "again",
		name: "Save again",
		stops: [
			stop("button", "Press"),
			stop("store", "Asks"),
			stop("text", "Cleans"),
			stop("store", "Saved one more time"),
			stop("clock", "Shows the time"),
		],
	},
	{
		id: "fail",
		name: "Fail to save",
		stops: [
			stop("menu", "Press"),
			stop("store", "Asks"),
			stop("text", "Cleans"),
			stop("store", "Not saved"),
		],
	},
];
const model = buildModel({ ...CONTENT, flows: FLOWS, diff: [] });
const at = (stepId: string) => stepContexts(model.flows, stepId);

test("a step has every moment of each flow, with its place in that flow", () => {
	const [save] = at("store");
	expect(save?.visits).toMatchObject([
		{ stop: 2, note: "Asks", from: "button", to: "text" },
		{ stop: 4, note: "Saved", from: "text", to: "clock" },
	]);
	expect(at("menu").map(({ flow }) => flow.id)).toEqual(["fail"]);
	expect(at("menu")[0]?.visits).toMatchObject([{ stop: 1, from: null }]);
	expect(at("lonely")).toEqual([]);
});

test("flows are together when their last visit has the same way through", () => {
	expect(
		waysThrough(at("store")).map(({ flows, visit, otherNotes }) => ({
			flows: flows.map(({ id }) => id),
			note: visit.note,
			otherNotes,
		})),
	).toEqual([
		{ flows: ["ok", "again"], note: "Saved", otherNotes: 1 },
		{ flows: ["fail"], note: "Not saved", otherNotes: 0 },
	]);
});

const arrivalAt = (stepId: string, visit: number, flow = 0) => {
	const found = at(stepId)[flow]?.visits[visit];
	if (!found) throw new Error("No visit");
	return visitArrival(model, found);
};

test("a visit says how the step before leads here, and on which line", () => {
	expect(arrivalAt("button", 0)).toBeNull();
	expect(arrivalAt("store", 0)).toEqual({
		word: "Called by",
		line: { stepId: "button", at: span("button.ts", 1, "save") },
	});
	// The call is in the step that the flow returns to.
	expect(arrivalAt("store", 1)).toEqual({
		word: "Back from",
		line: { stepId: "store", at: span("store.ts", 2, "clean") },
	});
});

test("the line of the agent wins only when the page can go to it", () => {
	const withWay = (line: [string, number]) => {
		const [flow] = buildModel({
			...CONTENT,
			links: [
				codeLink(span("button.ts", 1, "save"), span("store.ts", 1, "save")),
			],
			diff: [],
			flows: [
				{
					id: "f",
					name: "F",
					stops: [stop("button", ""), stop("store", "", line)],
				},
			],
		}).flows;
		const visit = flow && stepContexts([flow], "store")[0]?.visits[0];
		if (!visit) throw new Error("No visit");
		return visitArrival(model, visit)?.line?.at;
	};
	expect(withWay(["store.ts", 1])).toEqual({ path: "store.ts", line: 1 });
	expect(withWay(["other.ts", 9])).toMatchObject({
		path: "button.ts",
		line: 1,
	});
});
