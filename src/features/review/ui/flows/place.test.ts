import { describe, expect, test } from "bun:test";
import type { Flow } from "../../flows/schema";
import { groupFlows } from "./groups";
import { buildModel } from "./model";
import {
	isSideTrip,
	leaveGroups,
	movePlace,
	nextTarget,
	type PlaceAction,
	type PlaceContent,
	type PlaceState,
	previousTarget,
	readPlace,
	savePlace,
	startPlace,
	type TabPlace,
} from "./place";

const flow = (id: string, ...steps: string[]): Flow => ({
	id,
	name: `Flow ${id}`,
	stops: steps.map((step) => ({ step, note: step, way: null })),
});
/** `t` is a test of c. `e` and `g` are in no flow. */
const contentOf = (flows: Flow[], important: string[] = []): PlaceContent => ({
	...buildModel({
		steps: ["a", "b", "c", "d", "e", "g", "t"].map((id) => ({
			id,
			source: "agent",
			title: id,
			texts: null,
			ranges: [],
			files: [],
		})),
		links: [{ from: "t", to: "c", kind: "tests", source: "ai", line: null }],
		outsideUses: [],
		implementations: [],
		diff: [],
		flows,
	}),
	important,
});
const f1 = flow("f1", "c", "a", "c", "d");
const f2 = flow("f2", "b", "d");
const content = contentOf([f1, f2]);
const withList = contentOf([f1, f2], ["e", "g"]);

function started(from: PlaceContent): PlaceState {
	const state = startPlace(from);
	if (!state) throw new Error("No place");
	return state;
}
const go = (from: PlaceContent, state: PlaceState, ...actions: PlaceAction[]) =>
	actions.reduce((place, action) => movePlace(place, action, from), state);
const after = (...actions: PlaceAction[]) =>
	go(content, started(content), ...actions);

const at = (flowId: string, stop: number): TabPlace => ({
	tab: "flow",
	flowId,
	stop,
});
const inList = (stepId: string): TabPlace => ({ tab: "important", stepId });
const open = (stepId: string): PlaceAction => ({ type: "open", stepId });
const stop = (index: number): PlaceAction => ({
	type: "goToStop",
	at: at("f1", index),
});
const tab = (flowId: string): PlaceAction => ({
	type: "openTab",
	tab: { tab: "flow", flowId },
});
const lastTab: PlaceAction = { type: "openTab", tab: { tab: "important" } };
const scrolled = (scroll: number): PlaceAction => ({
	type: "scrolled",
	scroll,
});
const next: PlaceAction = { type: "next" };
const previous: PlaceAction = { type: "previous" };
const back: PlaceAction = { type: "back" };

test("the view starts at the first stop of the first flow, or else in the list", () => {
	expect(started(withList).now).toMatchObject({ stepId: "c", at: at("f1", 0) });
	expect(started(contentOf([], ["g"])).now).toMatchObject({
		stepId: "g",
		at: inList("g"),
	});
	expect(startPlace(contentOf([]))).toBeNull();
});

describe("next and previous", () => {
	test("follow the order of the flow, also when a step comes back", () => {
		const steps = [[], [next], [next, next], [next, next, next]].map(
			(moves) => after(...moves).now.stepId,
		);
		expect(steps).toEqual(["c", "a", "c", "d"]);
		expect(after(stop(2), previous).now).toMatchObject({
			stepId: "a",
			at: at("f1", 1),
		});
		expect(previousTarget(after(), content)).toBeNull();
	});

	test("the end of a flow opens the next tab where the user left it", () => {
		const end = after(tab("f2"), next, tab("f1"), stop(3));
		expect(nextTarget(end, content)).toEqual({
			at: at("f2", 1),
			stepId: "d",
			opensTab: true,
		});
		expect(go(content, end, next).now.at).toEqual(at("f2", 1));
	});

	test("the end of the last tab does nothing", () => {
		const end = after(tab("f2"), next);
		expect(nextTarget(end, content)).toBeNull();
		expect(go(content, end, next)).toBe(end);
	});

	test("a flow that comes later is behind the last one, and the place stays", () => {
		const first = contentOf([f1]);
		const end = go(first, started(first), open("e"), stop(3));
		expect(nextTarget(end, first)).toBeNull();
		expect(isSideTrip(end, content)).toBe(false);
		expect(previousTarget(end, content)?.stepId).toBe("c");
		expect(go(content, end, next).now.at).toEqual(at("f2", 0));
	});
});

test("each tab opens at the stop where the user left it, also after Back", () => {
	expect(after(stop(1), tab("f2"), next, tab("f1")).now.at).toEqual(
		at("f1", 1),
	);
	expect(after(tab("f2"), next, back, back, tab("f2")).now.at).toEqual(
		at("f2", 0),
	);
	// The open tab ends a side trip.
	expect(after(stop(1), open("e"), tab("f1")).now).toMatchObject({
		stepId: "a",
		at: at("f1", 1),
	});
});

describe("a side trip", () => {
	test("the flow waits at its stop, and both buttons lead to it or after it", () => {
		for (const id of ["d", "e"]) {
			const away = after(stop(1), open(id));
			expect(isSideTrip(away, content)).toBe(true);
			expect(previousTarget(away, content)?.stepId).toBe("a");
			expect(nextTarget(away, content)?.stepId).toBe("c");
			expect(go(content, away, previous).now).toMatchObject({
				stepId: "a",
				at: at("f1", 1),
			});
			expect(go(content, away, next).now).toMatchObject({
				stepId: "c",
				at: at("f1", 2),
			});
		}
	});

	test("the next stop is not a side trip", () => {
		const moved = after(open("a"));
		expect(moved.now.at).toEqual(at("f1", 1));
		expect(isSideTrip(moved, content)).toBe(false);
	});

	test("a link to the first step of the next tab does not leave the flow", () => {
		const away = after(stop(3), open("b"));
		expect(away.now.at).toEqual(at("f1", 3));
		expect(isSideTrip(away, content)).toBe(true);
	});
});

describe("back", () => {
	test("returns to the step, its scroll position and its tab", () => {
		const place = after(
			next,
			scrolled(120),
			open("d"),
			scrolled(300),
			tab("f2"),
			back,
			back,
		);
		expect(place.now).toEqual({ stepId: "a", scroll: 120, at: at("f1", 1) });
		expect(place.trail).toHaveLength(1);
	});

	test("goes to an earlier place, and forgets what came after it", () => {
		const place = after(next, next, next, { type: "back", trailIndex: 1 });
		expect(place.now.at).toEqual(at("f1", 1));
		expect(place.trail.map(({ stepId }) => stepId)).toEqual(["c"]);
	});

	test("a press on the open stop is no new place", () => {
		const place = after(next, stop(1));
		expect(place.trail).toHaveLength(1);
		expect(go(content, after(), back)).toEqual(after());
	});

	test("remembers the last 50 places", () => {
		const moves = Array.from({ length: 60 }, (_, index) =>
			open(index % 2 === 0 ? "e" : "g"),
		);
		const { trail } = after(...moves);
		expect(trail).toHaveLength(50);
		expect(trail.at(-1)?.stepId).toBe("e");
	});
});

describe("arrival", () => {
	const line = { path: "x.ts", line: 4 };

	test("a link can name a line to show, and the next move does not show it again", () => {
		const there = after(scrolled(80), { type: "open", stepId: "d", line });
		expect(there.arrival.line).toEqual(line);
		expect(go(content, there, next).arrival.line).toBeNull();
		expect(go(content, there, back)).toMatchObject({
			now: { stepId: "c", scroll: 80 },
			arrival: { line: null },
		});
	});

	test("a test opens in its code", () => {
		const place = after(open("e"), open("t"));
		expect(place).toMatchObject({
			now: { stepId: "c" },
			arrival: { test: "t" },
			openTests: ["t"],
		});
		expect(go(content, place, back, open("t")).openTests).toEqual(["t"]);
	});

	test("only a move is a new visit", () => {
		const place = after();
		const same = go(content, place, scrolled(40), {
			type: "setTestsOpen",
			testIds: ["t"],
			open: true,
		});
		expect(same.visit).toBe(place.visit);
		expect(same.openTests).toEqual(["t"]);
		// The same step again, so the page can show another line of it.
		const again = go(content, same, { type: "open", stepId: "c", line });
		expect(again.visit).not.toBe(place.visit);
		expect(again.now.scroll).toBe(40);
	});
});

test("knows what opened each step", () => {
	const ways = (...actions: PlaceAction[]) =>
		actions.map((_, index) => after(...actions.slice(0, index + 1)).openedBy);
	expect(started(content).openedBy).toBe("start");
	expect(ways(next, previous, stop(2), tab("f2"), back)).toEqual([
		"next",
		"previous",
		"stop",
		"tab",
		"back",
	]);
	// The press on the next step is the same as Next. Any other step is a look.
	expect(ways(open("a"), open("e"), previous, open("e"), next)).toEqual([
		"next",
		"link",
		"back",
		"link",
		"next",
	]);
	// A press on the stop where the flow waits also ends the look.
	expect(ways(open("e"), stop(0))).toEqual(["link", "back"]);
	// Nothing was opened.
	expect(ways(next, scrolled(4))).toEqual(["next", "next"]);
});

test("another flow of a group is another tab, and not a stop", () => {
	const [first, second] = content.flows;
	if (!first || !second) throw new Error("No flows");
	const group = { ...first, id: "group f1", members: [first, second] };
	const grouped = { ...content, flows: [group] };
	const follow = { type: "goToStop", at: at("f1", 1) } as const;
	const followed = go(grouped, started(grouped), follow);
	expect(followed.openedBy).toBe("tab");
	expect(
		go(grouped, followed, { type: "goToStop", at: at("f1", 2) }).openedBy,
	).toBe("stop");
});

test("tests close alone, and stay open in other steps", () => {
	const set = (testIds: string[], isOpen: boolean): PlaceAction => ({
		type: "setTestsOpen",
		testIds,
		open: isOpen,
	});
	expect(
		after(set(["t", "e"], true), set(["t"], true), set(["e"], false)).openTests,
	).toEqual(["t"]);
});

describe("the list of important changes", () => {
	const start = started(withList);

	test("comes after the last flow, and has the same moves", () => {
		const inFlow = go(withList, start, tab("f2"), next);
		const first = go(withList, inFlow, next);
		expect(first.now).toMatchObject({ stepId: "e", at: inList("e") });
		expect(go(withList, first, open("a"), previous).now.stepId).toBe("e");
		const last = go(withList, first, open("a"), next);
		expect(last.now.at).toEqual(inList("g"));
		expect(nextTarget(last, withList)).toBeNull();
		expect(go(withList, last, tab("f1"), lastTab).now.at).toEqual(inList("g"));
	});

	test("keeps the place when a score changes the list", () => {
		const state = go(withList, start, lastTab);
		const changed = contentOf([f1, f2], ["g", "a", "e", "b"]);
		expect(previousTarget(state, changed)?.stepId).toBe("a");
		expect(nextTarget(state, changed)?.stepId).toBe("b");
	});

	test("opens at the first step when the one of last time is not in it now", () => {
		const left = go(withList, start, lastTab, tab("f1"));
		const changed = contentOf([f1, f2], ["g"]);
		expect(go(changed, left, lastTab).now.stepId).toBe("g");
		// With no step, there is nothing to open.
		expect(go(content, left, lastTab)).toBe(left);
	});
});

describe("the saved place", () => {
	const memory = () => {
		const values = new Map<string, string>();
		return {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => {
				values.set(key, value);
			},
		};
	};
	const saved = (state: PlaceState) => {
		const storage = memory();
		savePlace(storage, "build 1", state);
		return storage;
	};
	const line = { path: "x.ts", line: 4 };
	const place = go(
		withList,
		started(withList),
		lastTab,
		tab("f2"),
		scrolled(70),
		open("t"),
		{ type: "open", stepId: "d", line },
		scrolled(90),
	);

	test("comes back with its trail and tabs, and without the line to show", () => {
		expect(readPlace(saved(place), "build 1", withList)).toEqual({
			...place,
			visit: 0,
			openedBy: "start",
			arrival: { line: null, test: null, from: null },
		});
	});

	test("is not used in another build, or when there is none", () => {
		expect(readPlace(saved(place), "build 2", withList)).toBeNull();
		expect(readPlace(memory(), "build 1", withList)).toBeNull();
	});

	test("is not used when it has another form", () => {
		const storage = memory();
		storage.setItem("flows-place", '{"buildId":"build 1","place":{}}');
		expect(readPlace(storage, "build 1", withList)).toBeNull();
	});

	test("of a group is the first flow that has the step, when the groups are gone", () => {
		const own = contentOf([
			flow("g1", "a", "b", "c"),
			flow("g2", "e", "b", "c", "b"),
		]);
		const grouped = { ...own, flows: groupFlows(own) };
		const inGroup = go(
			grouped,
			started(grouped),
			open("b"),
			{ type: "goToStop", at: at("group g1", 1) },
			tab("g2"),
			tab("group g1"),
		);
		expect(inGroup.now).toMatchObject({ stepId: "e", at: at("group g1", 1) });
		expect(readPlace(saved(inGroup), "build 1", own)).toMatchObject({
			now: { stepId: "e", at: at("g2", 0) },
			trail: [
				{ stepId: "a", at: at("g1", 0) },
				{ stepId: "b", at: at("g1", 0) },
				{ stepId: "e", at: at("g2", 0) },
				{ stepId: "e", at: at("g2", 0) },
			],
		});
		expect(leaveGroups(inGroup, grouped)).toBe(inGroup);
	});

	test("is not used when a step, a flow or a stop in it is gone", () => {
		const { now, trail } = place;
		const broken: PlaceState[] = [
			{ ...place, now: { ...now, stepId: "gone" } },
			{ ...place, now: { ...now, at: at("gone", 0) } },
			{ ...place, now: { ...now, at: at("f1", 9) } },
			{ ...place, trail: [...trail, { ...now, stepId: "gone" }] },
			{ ...place, tabs: { important: inList("gone") } },
		];
		for (const state of broken)
			expect(readPlace(saved(state), "build 1", withList)).toBeNull();
	});
});
