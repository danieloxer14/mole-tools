import {
	type FlowsModel,
	type FlowView,
	LINK_WORDS,
	type LinkedStep,
} from "./model";

/** The linked steps of one step that the graph does not show yet. */
export type FoldSide = "callers" | "needs";
export const foldKey = (stepId: string, side: FoldSide) => `${side} ${stepId}`;

/** A graph with this many steps is easy to read, so nothing in it starts folded. */
const SMALL_GRAPH = 12;

export interface GraphNode {
	id: string;
	/** Its stops in the flow, from 1. Empty for a step that is only linked. */
	stops: readonly number[];
	/** Linked steps that belong to no other step of the flow. */
	folds: Readonly<Record<FoldSide, readonly string[]>>;
}

/** All links between two steps, as one line. */
export interface GraphLink {
	/** The step that calls or uses the other one. */
	from: string;
	to: string;
	/** The words as `from` reads them, such as "Calls". */
	out: string;
	/** The words as `to` reads them, such as "Called by". */
	in: string;
	/** The other step also calls or uses this one. */
	isBothWays: boolean;
}

export interface FlowGraph {
	nodes: readonly GraphNode[];
	links: readonly GraphLink[];
}

const isShownLink = ({ betweenTests }: LinkedStep) => !betweenTests;

/**
 * The steps of a flow and their linked steps. A linked step shows at once when it joins
 * two steps of the flow. The others are in a fold, because a step can have many.
 */
export function buildFlowGraph(
	{ byId }: Pick<FlowsModel, "byId">,
	flow: Pick<FlowView, "stops">,
	openFolds: ReadonlySet<string>,
): FlowGraph {
	const stopsOf = new Map<string, number[]>();
	flow.stops.forEach(({ stepId }, index) => {
		stopsOf.set(stepId, [...(stopsOf.get(stepId) ?? []), index + 1]);
	});
	const neighbours = (id: string, side: FoldSide) =>
		(byId.get(id)?.[side] ?? [])
			.filter(isShownLink)
			.map(({ stepId }) => stepId);

	const ownersOf = new Map<string, Set<string>>();
	for (const id of stopsOf.keys())
		for (const other of [
			...neighbours(id, "callers"),
			...neighbours(id, "needs"),
		])
			if (!stopsOf.has(other))
				ownersOf.set(other, (ownersOf.get(other) ?? new Set()).add(id));

	const shown = new Set(stopsOf.keys());
	const linked = new Set<string>();
	const foldsOf = (id: string): GraphNode["folds"] => {
		const own = (side: FoldSide) =>
			neighbours(id, side).filter((other) => ownersOf.get(other)?.size === 1);
		const callers = own("callers");
		// A step on both sides is in one fold only.
		const needs = own("needs").filter((other) => !callers.includes(other));
		return { callers, needs };
	};
	const main = [...stopsOf].map(([id, stops]) => ({
		id,
		stops,
		folds: foldsOf(id),
	}));
	for (const [id, owners] of ownersOf) if (owners.size > 1) linked.add(id);
	for (const { id, folds } of main)
		for (const side of ["callers", "needs"] as const)
			if (openFolds.has(foldKey(id, side)))
				for (const other of folds[side]) linked.add(other);
	for (const id of linked) shown.add(id);

	return {
		nodes: [
			...main,
			...[...linked].map((id) => ({
				id,
				stops: [],
				folds: { callers: [], needs: [] },
			})),
		],
		links: linksBetween(byId, shown),
	};
}

/** Every fold of the graph that has steps. */
export const foldsIn = ({ nodes }: FlowGraph): string[] =>
	nodes.flatMap(({ id, folds }) =>
		(["callers", "needs"] as const)
			.filter((side) => folds[side].length > 0)
			.map((side) => foldKey(id, side)),
	);

/** The folds that are open until the user changes them. */
export function startFolds(
	model: Pick<FlowsModel, "byId">,
	flow: Pick<FlowView, "stops">,
): ReadonlySet<string> {
	const all = new Set(foldsIn(buildFlowGraph(model, flow, new Set())));
	const { nodes } = buildFlowGraph(model, flow, all);
	return nodes.length <= SMALL_GRAPH ? all : new Set();
}

function linksBetween(
	byId: FlowsModel["byId"],
	shown: ReadonlySet<string>,
): GraphLink[] {
	const links = new Map<string, GraphLink>();
	for (const from of shown)
		for (const need of byId.get(from)?.needs ?? []) {
			const to = need.stepId;
			if (!shown.has(to) || !isShownLink(need)) continue;
			const link: GraphLink = {
				from,
				to,
				out: need.word,
				in: LINK_WORDS[need.link.kind].from,
				isBothWays: false,
			};
			const other = links.get(`${to} ${from}`);
			if (other)
				links.set(`${to} ${from}`, {
					...other,
					out: `${other.out}, ${link.in.toLowerCase()}`,
					in: `${other.in}, ${link.out.toLowerCase()}`,
					isBothWays: true,
				});
			else links.set(`${from} ${to}`, link);
		}
	return [...links.values()];
}
