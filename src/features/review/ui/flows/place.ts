import { z } from "zod";
import type { OpenedBy } from "../../analytics/events";
import type { CodePlace } from "../../flows/schema";
import { groupFlows } from "./groups";
import type { FlowsModel, FlowView } from "./model";

/** Which step is open, and how the user got there. */

const TabPlaceSchema = z.discriminatedUnion("tab", [
	z.object({
		tab: z.literal("flow"),
		flowId: z.string(),
		stop: z.number().int().nonnegative(),
	}),
	// A step and not a number, because a new score can change the list.
	z.object({ tab: z.literal("important"), stepId: z.string() }),
]);
/** A stop of a flow, or a step in the list "Other important changes". */
export type TabPlace = z.infer<typeof TabPlaceSchema>;

const PlaceSchema = z.object({
	/** Where the tab stands, or waits during a side trip. */
	at: TabPlaceSchema,
	/** The step on the screen. */
	stepId: z.string(),
	scroll: z.number(),
});
export type Place = z.infer<typeof PlaceSchema>;

const SavedStateSchema = z.object({
	now: PlaceSchema,
	/** Where the user was before, oldest first. */
	trail: z.array(PlaceSchema),
	/** Where the user left each tab. */
	tabs: z.record(z.string(), TabPlaceSchema),
	openTests: z.array(z.string()),
});

export interface PlaceState extends z.infer<typeof SavedStateSchema> {
	/** One more with each move, so the page knows when to scroll. */
	visit: number;
	/** For the analytics. */
	openedBy: Exclude<OpenedBy, "test">;
	/** What to show on arrival. */
	arrival: {
		line: CodePlace | null;
		test: string | null;
		/** The step at the other end of the link that the user followed. */
		from: string | null;
	};
}

export type TabId = { tab: "flow"; flowId: string } | { tab: "important" };

/** What the user can move in. It changes during a build, so the state has only IDs. */
export interface PlaceContent
	extends Pick<FlowsModel, "flows" | "steps" | "byId"> {
	/** The steps that the last tab shows. */
	important: readonly string[];
}

export type PlaceAction =
	| { type: "openTab"; tab: TabId }
	| { type: "goToStop"; at: TabPlace }
	| { type: "open"; stepId: string; line?: CodePlace }
	| { type: "next" | "previous" }
	| { type: "back"; trailIndex?: number }
	| { type: "setTestsOpen"; testIds: readonly string[]; open: boolean }
	| { type: "scrolled"; scroll: number };

interface Stop {
	at: TabPlace;
	stepId: string;
}

/** Where Next or Previous goes. */
export interface Target extends Stop {
	opensTab: boolean;
}

const TRAIL_LENGTH = 50;
const NOTHING_TO_SHOW = { line: null, test: null, from: null };

const tabKey = (tab: TabId): string =>
	tab.tab === "flow" ? `flow ${tab.flowId}` : tab.tab;

const isSameStop = (a: TabPlace, b: TabPlace): boolean =>
	a.tab === "flow"
		? b.tab === "flow" && a.flowId === b.flowId && a.stop === b.stop
		: b.tab === "important" && a.stepId === b.stepId;

const isSameTab = (a: TabPlace, b: TabPlace): boolean =>
	tabKey(a) === tabKey(b);

/** A flow, and the tab that has it. The flows of a group have no tab of their own. */
export function findFlow(
	flows: readonly FlowView[],
	flowId: string,
): { flow: FlowView; tab: FlowView } | null {
	for (const tab of flows) {
		const flow = [tab, ...(tab.members ?? [])].find(({ id }) => id === flowId);
		if (flow) return { flow, tab };
	}
	return null;
}

/** Null when the flow has no such stop. */
function stopAt(
	at: TabPlace,
	{ flows }: Pick<PlaceContent, "flows">,
): Stop | null {
	const stepId =
		at.tab === "flow"
			? findFlow(flows, at.flowId)?.flow.stops[at.stop]?.stepId
			: at.stepId;
	return stepId === undefined ? null : { at, stepId };
}

/** The stop before or after `at`, in the same tab. */
function neighbour(
	at: TabPlace,
	offset: 1 | -1,
	content: PlaceContent,
): Stop | null {
	if (at.tab === "flow")
		return stopAt({ ...at, stop: at.stop + offset }, content);
	// A step that left the list is at -1, so Next goes to the first one.
	const stepId =
		content.important[content.important.indexOf(at.stepId) + offset];
	return stepId === undefined ? null : stopAt({ ...at, stepId }, content);
}

function firstStop(tab: TabId, content: PlaceContent): Stop | null {
	if (tab.tab === "flow") return stopAt({ ...tab, stop: 0 }, content);
	const [stepId] = content.important;
	return stepId === undefined ? null : stopAt({ ...tab, stepId }, content);
}

function tabAfter(tab: TabId, { flows }: PlaceContent): TabId | null {
	if (tab.tab === "important") return null;
	const found = findFlow(flows, tab.flowId);
	// After one flow of a group, the user goes on with the whole group.
	if (found && found.tab !== found.flow)
		return { tab: "flow", flowId: found.tab.id };
	const next = flows[flows.findIndex(({ id }) => id === tab.flowId) + 1];
	return next ? { tab: "flow", flowId: next.id } : { tab: "important" };
}

/** The tabs, with the place of the open one. */
const keepTab = ({ tabs, now }: PlaceState): PlaceState["tabs"] => ({
	...tabs,
	[tabKey(now.at)]: now.at,
});

/** The place where the user left a tab, or else its first one. */
function whereLeft(
	state: PlaceState,
	tab: TabId,
	content: PlaceContent,
): Stop | null {
	const left = keepTab(state)[tabKey(tab)];
	const isThere =
		left?.tab === "flow" ||
		(left !== undefined && content.important.includes(left.stepId));
	return isThere ? stopAt(left, content) : firstStop(tab, content);
}

/** Null when there is no step to start with. */
export function startPlace(content: PlaceContent): PlaceState | null {
	const [flow] = content.flows;
	const start = firstStop(
		flow ? { tab: "flow", flowId: flow.id } : { tab: "important" },
		content,
	);
	return (
		start && {
			now: { ...start, scroll: 0 },
			trail: [],
			tabs: {},
			openTests: [],
			visit: 0,
			openedBy: "start",
			arrival: NOTHING_TO_SHOW,
		}
	);
}

/** The user opened another step than the current stop, and the tab waits. */
export const isSideTrip = (
	{ now }: PlaceState,
	content: PlaceContent,
): boolean => stopAt(now.at, content)?.stepId !== now.stepId;

/** After a side trip, the tab goes on behind the stop where it waits. */
export function nextTarget(
	state: PlaceState,
	content: PlaceContent,
): Target | null {
	const next = neighbour(state.now.at, 1, content);
	if (next) return { ...next, opensTab: false };
	const tab = tabAfter(state.now.at, content);
	const stop = tab && whereLeft(state, tab, content);
	return stop && { ...stop, opensTab: true };
}

/** During a side trip, this is the stop where the tab waits. */
export function previousTarget(
	state: PlaceState,
	content: PlaceContent,
): Target | null {
	const { at } = state.now;
	const stop = isSideTrip(state, content)
		? stopAt(at, content)
		: neighbour(at, -1, content);
	return stop && { ...stop, opensTab: false };
}

function arrive(
	state: PlaceState,
	{ at, stepId }: Stop,
	arrival: PlaceState["arrival"] = NOTHING_TO_SHOW,
): PlaceState {
	const { now, trail, openTests } = state;
	const { test } = arrival;
	const isSameStep = stepId === now.stepId;
	return {
		now: { at, stepId, scroll: isSameStep ? now.scroll : 0 },
		trail:
			isSameStep && isSameStop(at, now.at)
				? trail
				: [...trail, now].slice(-TRAIL_LENGTH),
		tabs: keepTab(state),
		openTests:
			test === null || openTests.includes(test)
				? openTests
				: [...openTests, test],
		visit: state.visit + 1,
		openedBy: state.openedBy,
		arrival,
	};
}

function open(
	state: PlaceState,
	{ stepId, line }: Extract<PlaceAction, { type: "open" }>,
	content: PlaceContent,
): PlaceState {
	// A test has no page of its own when it belongs to code.
	const host = content.byId.get(stepId)?.host ?? null;
	const opened = host ?? stepId;
	const next = nextTarget(state, content);
	const isNext = next?.stepId === opened && !next.opensTab;
	return arrive(
		state,
		{ at: isNext ? next.at : state.now.at, stepId: opened },
		{
			line: line ?? null,
			test: host === null ? null : stepId,
			from: line ? state.now.stepId : null,
		},
	);
}

export function movePlace(
	state: PlaceState,
	action: PlaceAction,
	content: PlaceContent,
): PlaceState {
	const moved = placeAfter(state, action, content);
	return moved.visit === state.visit
		? moved
		: { ...moved, openedBy: openedBy(action, state.now.at, moved.now.at) };
}

/** A tab that stays at its stop waits during a side trip, or the side trip ends. */
function openedBy(
	{ type }: PlaceAction,
	before: TabPlace,
	after: TabPlace,
): PlaceState["openedBy"] {
	const isWaiting = isSameStop(before, after);
	if (type === "open") return isWaiting ? "link" : "next";
	if (type === "back" || isWaiting) return "back";
	if (type === "next" || type === "previous") return type;
	// In a group, the user follows another flow with a move to one of its stops.
	return type === "openTab" || !isSameTab(before, after) ? "tab" : "stop";
}

function placeAfter(
	state: PlaceState,
	action: PlaceAction,
	content: PlaceContent,
): PlaceState {
	const goTo = (stop: Stop | null) => (stop ? arrive(state, stop) : state);
	switch (action.type) {
		case "openTab":
			return goTo(whereLeft(state, action.tab, content));
		case "goToStop":
			return goTo(stopAt(action.at, content));
		case "open":
			return open(state, action, content);
		case "next":
			return goTo(nextTarget(state, content));
		case "previous":
			return goTo(previousTarget(state, content));
		case "back": {
			const index = action.trailIndex ?? state.trail.length - 1;
			const place = state.trail[index];
			if (!place) return state;
			return {
				...state,
				now: place,
				trail: state.trail.slice(0, index),
				tabs: keepTab(state),
				visit: state.visit + 1,
				arrival: NOTHING_TO_SHOW,
			};
		}
		case "setTestsOpen": {
			const others = state.openTests.filter(
				(id) => !action.testIds.includes(id),
			);
			return {
				...state,
				openTests: action.open ? [...others, ...action.testIds] : others,
			};
		}
		case "scrolled":
			return { ...state, now: { ...state.now, scroll: action.scroll } };
	}
}

/**
 * The same place after Grouped flows was turned off. Each flow is also there without
 * groups, but a group is not. So a stop of a group becomes the stop of its first flow that
 * has the step.
 */
export function leaveGroups(
	state: PlaceState,
	content: Omit<PlaceContent, "important">,
): PlaceState {
	const { now, trail, tabs } = state;
	const isGone = (at: TabPlace) =>
		at.tab === "flow" && findFlow(content.flows, at.flowId) === null;
	const places = [now, ...trail];
	if (!places.some(({ at }) => isGone(at)) && !Object.values(tabs).some(isGone))
		return state;
	const groups = groupFlows(content);
	const inFlow = (at: TabPlace): TabPlace => {
		if (at.tab !== "flow" || !isGone(at)) return at;
		const stepId = stopAt(at, { flows: groups })?.stepId;
		for (const { id, stops } of findFlow(groups, at.flowId)?.tab.members ??
			[]) {
			const stop = stops.findIndex((each) => each.stepId === stepId);
			if (stop >= 0) return { ...at, flowId: id, stop };
		}
		return at;
	};
	return {
		...state,
		now: { ...now, at: inFlow(now.at) },
		trail: trail.map((place) => ({ ...place, at: inFlow(place.at) })),
		tabs: Object.fromEntries(
			Object.values(tabs)
				.map(inFlow)
				.map((at) => [tabKey(at), at]),
		),
	};
}

const STORAGE_KEY = "flows-place";
const SavedPlaceSchema = z.object({
	buildId: z.string(),
	state: SavedStateSchema,
});

export function savePlace(
	storage: Pick<Storage, "setItem">,
	buildId: string,
	state: PlaceState,
): void {
	storage.setItem(STORAGE_KEY, JSON.stringify({ buildId, state }));
}

/** Null when the saved place is of another build, or when something in it is gone. */
export function readPlace(
	storage: Pick<Storage, "getItem">,
	buildId: string,
	content: Omit<PlaceContent, "important">,
): PlaceState | null {
	const saved = SavedPlaceSchema.safeParse(
		JSON.parse(storage.getItem(STORAGE_KEY) ?? "null"),
	);
	if (!saved.success || saved.data.buildId !== buildId) return null;
	// The scroll position is saved, so the page does not go to the line of a link again.
	const state = leaveGroups(
		{
			...saved.data.state,
			visit: 0,
			openedBy: "start",
			arrival: NOTHING_TO_SHOW,
		},
		content,
	);
	const places = [state.now, ...state.trail];
	const stops = [...places.map(({ at }) => at), ...Object.values(state.tabs)];
	const stepIds = [
		...places.map(({ stepId }) => stepId),
		...stops.map((at) => stopAt(at, content)?.stepId ?? ""),
		...state.openTests,
	];
	return stepIds.every((id) => content.byId.has(id)) ? state : null;
}
