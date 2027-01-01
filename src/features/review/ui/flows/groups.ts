import type { FlowsModel, FlowView } from "./model";

/** Two flows belong together when they share this part of the shorter one. */
const MIN_PART = 0.5;
/** A flow can have only two steps, and one shared step says little. */
const MIN_STEPS = 2;

const sharedSteps = (a: FlowView, b: FlowView): number =>
	a.stepIds.filter((id) => b.stepIds.includes(id)).length;

function belongTogether(a: FlowView, b: FlowView): boolean {
	const shared = sharedSteps(a, b);
	return (
		shared >= MIN_STEPS &&
		shared >= MIN_PART * Math.min(a.stepIds.length, b.stepIds.length)
	);
}

/** A tab for each group of flows that share steps. Any other flow stays as it is. */
export function groupFlows({
	flows,
	steps,
}: Pick<FlowsModel, "flows" | "steps">): FlowView[] {
	const readingOrder = steps.map(({ id }) => id);
	const left = new Set(flows);
	const tabs: FlowView[] = [];
	for (const first of flows) {
		if (!left.delete(first)) continue;
		const found = new Set([first]);
		// The set also gives the flows that come while it runs.
		for (const flow of found)
			for (const other of left)
				if (belongTogether(flow, other)) {
					left.delete(other);
					found.add(other);
				}
		const members = flows.filter((flow) => found.has(flow));
		tabs.push(members.length > 1 ? joined(members, readingOrder) : first);
	}
	return tabs;
}

function joined(
	members: readonly FlowView[],
	readingOrder: readonly string[],
): FlowView {
	const stepIds = mergedOrder(members, readingOrder);
	return {
		id: `group ${members[0]?.id}`,
		name: nameOf(members),
		stops: stepIds.map((stepId) => ({
			stepId,
			note: "",
			way: null,
			arrival: null,
		})),
		stepIds,
		members,
	};
}

/** The name of the flow that shares the most steps with the others. */
function nameOf(members: readonly FlowView[]): string {
	const shares = (flow: FlowView) =>
		members.reduce((sum, other) => sum + sharedSteps(flow, other), 0);
	const [most] = members.toSorted((a, b) => shares(b) - shares(a));
	return most?.name ?? "";
}

/**
 * Each step of the flows one time. Only the first visit of a flow to a step counts.
 *
 * 1. A step comes after every step that most flows have before it. The pairs on which the
 *    flows agree decide first. With equal votes, the first flow decides.
 * 2. A pair that would close a loop does not count.
 * 3. A branch goes on to its end before the next one starts. When two branches start, the
 *    one of more flows is first, and then the one that is first in the reading order.
 */
export function mergedOrder(
	flows: readonly Pick<FlowView, "stepIds">[],
	readingOrder: readonly string[],
): string[] {
	const ids = readingOrder.filter((id) =>
		flows.some(({ stepIds }) => stepIds.includes(id)),
	);
	const before = new Map(ids.map((id) => [id, new Set<string>()]));
	const stepsBefore = (id: string) => before.get(id) ?? new Set<string>();
	for (const [first, second] of pairsByVotes(flows)) {
		if (stepsBefore(first).has(second)) continue;
		const added = [first, ...stepsBefore(first)];
		for (const [id, all] of before)
			if (id === second || all.has(second))
				for (const each of added) all.add(each);
	}

	const order: string[] = [];
	const left = new Set(ids);
	const lastBefore = (id: string) =>
		order.findLastIndex((each) => stepsBefore(id).has(each));
	const flowCount = (id: string) =>
		flows.filter(({ stepIds }) => stepIds.includes(id)).length;
	while (left.size > 0) {
		const [next] = [...left]
			.filter((id) => ![...stepsBefore(id)].some((each) => left.has(each)))
			.sort(
				(a, b) => lastBefore(b) - lastBefore(a) || flowCount(b) - flowCount(a),
			);
		// The pairs have no loop, so one step is always free.
		if (next === undefined) break;
		order.push(next);
		left.delete(next);
	}
	return order;
}

/** "This step is before that one", with the surest pair first. */
function pairsByVotes(
	flows: readonly Pick<FlowView, "stepIds">[],
): [string, string][] {
	const votes = new Map<string, Map<string, number>>();
	const votesFor = (first: string, second: string) =>
		votes.get(first)?.get(second) ?? 0;
	for (const { stepIds } of flows)
		stepIds.forEach((first, index) => {
			const own = votes.get(first) ?? new Map<string, number>();
			votes.set(first, own);
			for (const second of stepIds.slice(index + 1))
				own.set(second, (own.get(second) ?? 0) + 1);
		});
	return [...votes]
		.flatMap(([first, seconds]) =>
			[...seconds].map(([second, count]) => ({
				pair: [first, second] satisfies [string, string],
				count,
				lead: count - votesFor(second, first),
			})),
		)
		.filter(({ lead }) => lead >= 0)
		.sort((a, b) => b.lead - a.lead || b.count - a.count)
		.map(({ pair }) => pair);
}

/** The flows that a tab shows. */
export const flowsOf = (tab: FlowView): readonly FlowView[] =>
	tab.members ?? [tab];

/** A step in the picture of a tab. */
export interface PathStep {
	id: string;
	flows: readonly FlowView[];
	/** The flows that come back to it. */
	returning: readonly FlowView[];
	/** The flows that go from here to a step that is earlier in the picture. */
	goingBack: readonly FlowView[];
}

/** The way from one step to the next, for the flows that take it. */
export interface PathLink {
	from: string;
	to: string;
	flows: readonly FlowView[];
}

/** The branches of a group. Each flow goes from one new step to the next new one. */
export function flowPaths(tab: FlowView): {
	steps: readonly PathStep[];
	links: readonly PathLink[];
} {
	const { stepIds } = tab;
	const members = flowsOf(tab);
	const moves = members.flatMap((flow) =>
		flow.stepIds.slice(1).map((to, index) => {
			const from = flow.stepIds[index] ?? to;
			const isForward = stepIds.indexOf(from) < stepIds.indexOf(to);
			return { from, to, flow, isForward };
		}),
	);
	const links = Map.groupBy(
		moves.filter(({ isForward }) => isForward),
		({ from, to }) => `${from} ${to}`,
	);
	return {
		steps: stepIds.map((id) => ({
			id,
			flows: members.filter((flow) => flow.stepIds.includes(id)),
			returning: members.filter(
				({ stops }) => stops.filter(({ stepId }) => stepId === id).length > 1,
			),
			goingBack: moves
				.filter(({ from, isForward }) => from === id && !isForward)
				.map(({ flow }) => flow),
		})),
		links: [...links.values()].flatMap((same) => {
			const [first] = same;
			return first
				? [
						{
							from: first.from,
							to: first.to,
							flows: same.map(({ flow }) => flow),
						},
					]
				: [];
		}),
	};
}

/** The column of each step, from 0: one more than the last column that leads to it. */
export function pathColumns(tab: FlowView): {
	of: ReadonlyMap<string, number>;
	count: number;
} {
	const { steps, links } = flowPaths(tab);
	const of = new Map<string, number>();
	// The lines only go forward in the order of the steps.
	for (const { id } of steps)
		of.set(
			id,
			Math.max(
				-1,
				...links.flatMap(({ from, to }) =>
					to === id ? [of.get(from) ?? -1] : [],
				),
			) + 1,
		);
	return { of, count: Math.max(-1, ...of.values()) + 1 };
}

/** The letter of a flow in its group. */
export const flowLetter = (
	members: readonly FlowView[],
	flow: FlowView,
): string => String.fromCharCode(65 + members.indexOf(flow));
