import { describe, expect, test } from "bun:test";
import type { StepLinkKind } from "../../flows/schema";
import { buildFlowGraph, type FlowGraph, foldKey } from "./flow-graph";
import {
	LABEL_HEIGHT,
	layoutGraph,
	NODE_HEIGHT,
	NODE_WIDTH,
} from "./graph-layout";
import { type FlowsModel, LINK_WORDS, type LinkedStep } from "./model";

const KINDS: Record<string, StepLinkKind> = { Calls: "calls", Uses: "uses" };
/** Links as "from Calls to". */
function model(...links: string[]): Pick<FlowsModel, "byId"> {
	const sides = new Map<
		string,
		{ callers: LinkedStep[]; needs: LinkedStep[] }
	>();
	const sidesOf = (id: string) => {
		const own = sides.get(id) ?? { callers: [], needs: [] };
		sides.set(id, own);
		return own;
	};
	for (const text of links) {
		const [from = "", word = "", to = ""] = text.split(" ");
		const kind = KINDS[word] ?? "calls";
		const shared = { link: { kind }, betweenTests: false };
		const linked = (stepId: string, word: string) =>
			({ stepId, word, ...shared }) as LinkedStep;
		sidesOf(from).needs.push(linked(to, LINK_WORDS[kind].to));
		sidesOf(to).callers.push(linked(from, LINK_WORDS[kind].from));
	}
	return { byId: sides } as unknown as Pick<FlowsModel, "byId">;
}
const flow = (...stops: string[]) => ({
	stops: stops.map((stepId) => ({
		stepId,
		note: "",
		way: null,
		arrival: null,
	})),
});
const graphOf = (stops: string[], links: string[], ...open: string[]) =>
	buildFlowGraph(model(...links), flow(...stops), new Set(open));
const ids = ({ nodes }: FlowGraph) => nodes.map(({ id }) => id);

describe("the steps of the graph", () => {
	test("a step with several stops is one node with all its numbers", () => {
		const { nodes } = graphOf(["a", "b", "a"], ["a Calls b"]);
		expect(nodes.map(({ id, stops }) => [id, stops])).toEqual([
			["a", [1, 3]],
			["b", [2]],
		]);
	});

	test("a linked step shows when it joins two steps, and else it is in a fold", () => {
		const links = [
			"a Uses shared",
			"b Uses shared",
			"page Calls a",
			"a Calls only",
			"only Calls far",
		];
		const closed = graphOf(["a", "b"], links);
		expect(ids(closed)).toEqual(["a", "b", "shared"]);
		expect(closed.nodes[0]?.folds).toEqual({
			callers: ["page"],
			needs: ["only"],
		});
		// `far` has no link with the flow.
		const open = graphOf(["a", "b"], links, foldKey("a", "needs"));
		expect(ids(open)).toEqual(["a", "b", "shared", "only"]);
		expect(open.links.map(({ from, to }) => `${from} ${to}`)).toContain(
			"a only",
		);
	});

	test("a step that calls and is called is in one fold only", () => {
		const { nodes } = graphOf(["a"], ["a Calls x", "x Uses a"]);
		expect(nodes[0]?.folds).toEqual({ callers: ["x"], needs: [] });
	});
});

describe("the links of the graph", () => {
	test("a link has its words from both ends", () => {
		const { links } = graphOf(["b", "a"], ["a Calls b", "b Uses c"]);
		expect(links).toEqual([
			{ from: "a", to: "b", out: "Calls", in: "Called by", isBothWays: false },
		]);
	});

	test("two steps that use each other have one line", () => {
		const { links } = graphOf(["a", "b"], ["a Calls b", "b Uses a"]);
		expect(links).toEqual([
			{
				from: "a",
				to: "b",
				out: "Calls, used by",
				in: "Called by, uses",
				isBothWays: true,
			},
		]);
		const [line] = layoutGraph(
			graphOf(["a", "b"], ["a Calls b", "b Uses a"]),
		).links;
		expect(line?.arrows.match(/M/g)).toHaveLength(2);
	});
});

describe("the layout", () => {
	const links = [
		"a Calls b",
		"b Calls c",
		"a Uses d",
		"c Uses d",
		"e Uses d",
		"e Calls c",
	];
	const stops = ["b", "a", "c", "e", "d"];
	const drawn = layoutGraph(graphOf(stops, links));

	test("callers are left of the code that they need", () => {
		for (const { from, to } of drawn.links) {
			const right = (drawn.places.get(from)?.x ?? 0) + NODE_WIDTH;
			expect(right).toBeLessThan(drawn.places.get(to)?.x ?? 0);
		}
	});

	test("a cycle is drawn, and its arrow still points at the step that is called", () => {
		const { places, links } = layoutGraph(
			graphOf(["a", "b", "c"], ["a Calls b", "b Calls c", "c Calls a"]),
		);
		expect(new Set([...places.values()].map(({ x }) => x)).size).toBe(3);
		for (const { from, to, path, arrows } of links) {
			const start = places.get(from);
			const end = places.get(to);
			if (!start || !end) throw new Error("No place");
			const isBack = end.x < start.x;
			expect(Number(/^M(\S+)/.exec(path)?.[1])).toBeCloseTo(
				start.x + (isBack ? 0 : NODE_WIDTH),
				0,
			);
			expect(Number(/^M(\S+)/.exec(arrows)?.[1])).toBeCloseTo(
				end.x + (isBack ? NODE_WIDTH : 0),
				0,
			);
		}
	});

	const coveredIn = ({ links, places }: typeof drawn) => {
		const boxes = [
			...links.map(({ label, labelWidth }) => ({
				x: label.x - labelWidth / 2,
				y: label.y - LABEL_HEIGHT / 2,
				width: labelWidth,
				height: LABEL_HEIGHT,
			})),
			...[...places.values()].map(({ x, y }) => ({
				x,
				y,
				width: NODE_WIDTH,
				height: NODE_HEIGHT,
			})),
		];
		return boxes.flatMap((a, index) =>
			boxes
				.slice(index + 1)
				.filter(
					(b) =>
						a.x < b.x + b.width &&
						b.x < a.x + a.width &&
						a.y < b.y + b.height &&
						b.y < a.y + a.height,
				),
		);
	};
	test("a label is on no node and on no other label", () => {
		expect(coveredIn(drawn)).toEqual([]);
	});

	test("a large flow with a cycle and a shared step has no covered label", () => {
		const ids = Array.from({ length: 26 }, (_, index) => `s${index}`);
		const large = layoutGraph(
			graphOf(
				[...ids, "s0"],
				[
					...ids
						.slice(1)
						.map((id, index) => `s${Math.floor(index / 2)} Calls ${id}`),
					...ids.slice(3, 12).map((id) => `${id} Uses s1`),
					"s25 Calls s0",
				],
			),
		);
		expect(large.places.size).toBe(26);
		expect(coveredIn(large)).toEqual([]);
	});

	test("the same flow gives the same picture", () => {
		expect(layoutGraph(graphOf(stops, links))).toEqual(drawn);
	});
});
