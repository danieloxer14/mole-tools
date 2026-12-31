import type { FlowsModel, FlowsStatus, StepView } from "./model";

/** From High. */
const IMPORTANT = 4;

/** The code steps that no flow has. */
export interface ImportantList {
	/** Important steps that nothing in a flow leads to. */
	first: readonly string[];
	/** Important steps that the user can get to from a stop, with cards and tests. */
	reachable: readonly string[];
	/** The number of steps that are only in Code. */
	others: number;
}

/**
 * The list of the last tab. The scores and the flows decide it, and no AI. `keptId` is the
 * step where the tab stands: it stays, also when its score is lower now.
 */
export function importantList(
	{ flows, steps, byId }: FlowsModel,
	status: FlowsStatus,
	keptId: string | null,
): ImportantList {
	const inFlow = new Set(flows.flatMap(({ stepIds }) => stepIds));
	const outside = steps.filter(({ id, host }) => !host && !inFlow.has(id));
	// The user reads a test with its code, so its score is there too.
	const scoreOf = ({ id, tests }: StepView) =>
		Math.max(
			...[id, ...tests].map((each) => status.get(each)?.importance?.score ?? 0),
		);
	const list = outside
		.map((step) => ({ id: step.id, score: scoreOf(step) }))
		.filter(({ id, score }) => score >= IMPORTANT || id === keptId)
		.toSorted((a, b) => b.score - a.score)
		.map(({ id }) => id);
	const canReach = reachableFrom(inFlow, byId);
	return {
		first: list.filter((id) => !canReach.has(id)),
		reachable: list.filter((id) => canReach.has(id)),
		others: outside.length - list.length,
	};
}

/** Every step that the links lead to, in any number of presses. */
function reachableFrom(
	starts: Iterable<string>,
	byId: FlowsModel["byId"],
): ReadonlySet<string> {
	const found = new Set(starts);
	// A set also gives the values that come while it runs.
	for (const id of found) {
		const step = byId.get(id);
		if (!step) continue;
		const { callers, needs, links, tests, alsoTestedBy, host } = step;
		// A linked line in a test leads to all code that it checks.
		for (const { stepId } of [...callers, ...needs, ...links])
			found.add(stepId);
		for (const test of [...tests, ...alsoTestedBy]) found.add(test);
		// A test opens under its code.
		if (host) found.add(host);
	}
	return found;
}
