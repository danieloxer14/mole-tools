import type { CodePlace } from "../../flows/schema";
import {
	type FlowsModel,
	type FlowView,
	LINK_WORDS,
	placeKey,
	type StopView,
} from "./model";

/** One moment of a flow at a step. */
export interface Visit extends StopView {
	/** Its stop in the flow, from 1. */
	stop: number;
	/** The step before it. Null when the flow starts here. */
	from: string | null;
	/** The step after it. Null when the flow ends here. */
	to: string | null;
}

/** What one flow does at a step. */
export interface StepContext {
	flow: FlowView;
	visits: readonly Visit[];
}

export function stepContexts(
	flows: readonly FlowView[],
	stepId: string,
): StepContext[] {
	return flows.flatMap((flow) => {
		const visits = flow.stops.flatMap((stop, index): Visit[] =>
			stop.stepId === stepId
				? [
						{
							...stop,
							stop: index + 1,
							from: flow.stops[index - 1]?.stepId ?? null,
							to: flow.stops[index + 1]?.stepId ?? null,
						},
					]
				: [],
		);
		return visits.length > 0 ? [{ flow, visits }] : [];
	});
}

/** One description of a step, with the flows that have these words. */
export interface StepNote {
	note: string;
	flows: readonly FlowView[];
}

export function stepNotes(contexts: readonly StepContext[]): StepNote[] {
	const all = contexts.flatMap(({ flow, visits }) =>
		visits.map(({ note }) => ({ note, flow })),
	);
	return [...Map.groupBy(all, ({ note }) => note)].map(([note, same]) => ({
		note,
		flows: [...new Set(same.map(({ flow }) => flow))],
	}));
}

/** Flows that leave a step in the same way. */
export interface WayThrough {
	flows: readonly FlowView[];
	/** The last visit of the first of these flows. */
	visit: Visit;
	/** How many of the flows have other words for it. */
	otherNotes: number;
}

/**
 * The flows by where their last visit comes from and where it goes. That visit has the
 * result of the step. Words do not decide: "hidden true" and "hidden false" look the same,
 * and two notes that mean the same can share no word.
 */
export function waysThrough(contexts: readonly StepContext[]): WayThrough[] {
	const lasts = contexts.flatMap(({ flow, visits }) => {
		const visit = visits.at(-1);
		return visit ? [{ flow, visit }] : [];
	});
	return [
		...Map.groupBy(lasts, ({ visit }) => `${visit.from} ${visit.to}`).values(),
	].flatMap((same) => {
		const [first] = same;
		return first
			? [
					{
						flows: same.map(({ flow }) => flow),
						visit: first.visit,
						otherNotes: same.filter(
							({ visit }) => visit.note !== first.visit.note,
						).length,
					},
				]
			: [];
	});
}

/** How a flow gets to a step. */
export interface VisitArrival {
	/** For example "Called by". The number of the step before comes after it. */
	word: string;
	/** The line that leads here, in a step that can show it. */
	line: { stepId: string; at: CodePlace } | null;
}

/** Null when the flow starts here. */
export function visitArrival(
	{ byId }: Pick<FlowsModel, "byId">,
	{ stepId, from, arrival, way }: Visit,
): VisitArrival | null {
	const step = byId.get(stepId);
	const before = byId.get(from ?? "");
	if (!step || !before) return null;
	const need = before.needs.find((each) => each.stepId === stepId);
	const isReturn = arrival === "return";
	// Only a line with a link has a place that the page can go to.
	const withWay = [before, step].find(({ links }) =>
		links.some(({ at }) => way !== null && placeKey(at) === placeKey(way)),
	);
	const [caller, called] = isReturn ? [step, before] : [before, step];
	const call = caller.links.find(
		({ stepId: other, direction }) => other === called.id && direction === "to",
	);
	return {
		word: isReturn
			? "Back from"
			: need
				? LINK_WORDS[need.link.kind].from
				: "After",
		line:
			way && withWay
				? { stepId: withWay.id, at: way }
				: call
					? { stepId: caller.id, at: call.at }
					: null,
	};
}
