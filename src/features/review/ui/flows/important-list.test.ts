import { expect, test } from "bun:test";
import type { FlowStep, StepLink, StepLinkKind } from "../../flows/schema";
import type { ImportanceScore } from "../../importance";
import { importantList } from "./important-list";
import { buildModel } from "./model";

const step = (id: string): FlowStep => ({
	id,
	source: id === "rest" ? "rest" : "agent",
	title: id,
	texts: null,
	ranges: [{ path: `${id}.ts`, side: "new", startLine: 1, endLine: 1 }],
	files: [],
});
const name = (id: string) => ({
	path: `${id}.ts`,
	line: 1,
	startColumn: 0,
	endColumn: 1,
});
const link = (
	from: string,
	to: string,
	kind: StepLinkKind = "calls",
): StepLink => ({
	from,
	to,
	kind,
	source: "code",
	proof: {
		name: "",
		from: { path: `${from}.ts`, line: 1 },
		to: { path: `${to}.ts`, line: 1 },
		places: 1,
		marks: [{ from: name(from), declared: name(to) }],
	},
});
/** One flow with the step "stop". */
function listOf(
	scores: Record<string, ImportanceScore>,
	links: StepLink[] = [],
	{
		keptId = null,
		flows = ["stop"],
	}:
		| { keptId?: string; flows?: string[] }
		| { keptId?: null; flows?: string[] } = {},
) {
	const ids = [...new Set(["stop", ...Object.keys(scores)])];
	const model = buildModel({
		steps: ids.map(step),
		links,
		flows: flows.map((id) => ({
			id,
			name: id,
			stops: [{ step: id, note: "", way: null }],
		})),
		outsideUses: [],
		implementations: [],
		diff: [],
	});
	const status = new Map(
		ids.map((id) => {
			const score = scores[id];
			return [
				id,
				{
					viewed: false,
					importance: score ? { score, reason: "" } : null,
					drafts: 0,
					discussions: 0,
				},
			];
		}),
	);
	return importantList(model, status, keptId);
}

test("has High and Critical steps of no flow, Critical first, then in reading order", () => {
	const list = listOf({ stop: 5, a: 4, b: 5, c: 3, d: 4, e: 5, rest: 4 });
	expect(list).toEqual({
		first: ["b", "e", "a", "d", "rest"],
		reachable: [],
		others: 1,
	});
});

test("a step is reachable through a card, a chain in both directions, or a test", () => {
	const scores = {
		card: 5,
		chain: 5,
		tested: 5,
		helper: 5,
		alone: 5,
		pair: 5,
	} as const;
	const { first, reachable } = listOf({ ...scores, unit: 1, quiet: 1 }, [
		link("stop", "card"),
		link("quiet", "card"),
		link("quiet", "chain"),
		// The test belongs to the stop, and also checks other code.
		link("unit", "stop", "tests"),
		link("unit", "tested", "tests"),
		link("unit", "helper", "uses"),
		link("alone", "pair"),
	]);
	expect(first).toEqual(["alone", "pair"]);
	expect([...reachable].sort()).toEqual(["card", "chain", "helper", "tested"]);
});

test("an important test puts its code in the list, and is not there itself", () => {
	const { first, others } = listOf({ code: 2, unit: 5 }, [
		link("unit", "code", "tests"),
	]);
	expect(first).toEqual(["code"]);
	expect(others).toBe(0);
});

test("the open step stays when its score is lower now", () => {
	expect(listOf({ a: 5, b: 1 }, [], { keptId: "b" })).toEqual({
		first: ["a", "b"],
		reachable: [],
		others: 0,
	});
});

test("with no flow, steps that lead to each other still show", () => {
	const { first, reachable } = listOf({ a: 5, b: 5 }, [link("a", "b")], {
		flows: [],
	});
	expect(first).toEqual(["a", "b"]);
	expect(reachable).toEqual([]);
});
