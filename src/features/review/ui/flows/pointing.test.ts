import { describe, expect, test } from "bun:test";
import type { LinkTarget } from "./link-lines";
import {
	createPointing,
	glowing,
	isStrong,
	NOTHING,
	type Pointing,
	type PointingEvent,
	point,
	type Source,
} from "./pointing";

const target = (stepId: string): LinkTarget => ({
	stepId,
	word: "Calls",
	other: { path: "b.ts", line: 1, startColumn: 0, endColumn: 3 },
});
const [first, second] = [target("s1"), target("s2")];
const anchor = document.createElement("span");
const card: Source = { kind: "card", stepId: "s1" };
const name: Source = { kind: "name", line: "a:1", targets: [first] };
const label: Source = { kind: "label", line: "a:1", targets: [first] };
const option = (of: LinkTarget): Source => ({
	kind: "option",
	line: "a:1",
	target: of,
});
const enter = (source: Source, canOpen = true): PointingEvent => ({
	type: "enter",
	source,
	anchor,
	canOpen,
});
const list = { line: "a:1", targets: [first, second], anchor };
const after = (events: PointingEvent[], state: Pointing = NOTHING) =>
	events.reduce(point, state);

describe("opening a preview", () => {
	test.each([
		["card", card, 400],
		["name", name, 500],
		["label", label, 500],
	] as const)("a %s opens it when the pointer stays", (_, source, ms) => {
		const waiting = after([enter(source)]);
		expect(waiting.preview).toBeNull();
		expect(waiting.opens?.ms).toBe(ms);
		expect(after([{ type: "opened" }], waiting).preview).toMatchObject({
			source,
			stepId: "s1",
		});
	});

	test("a pointer that did not come here opens nothing, and one that moves on does not start again", () => {
		expect(after([enter(card, false)]).opens).toBeNull();
		const waiting = after([enter(name)]);
		expect(after([enter(name)], waiting).opens).toBe(waiting.opens);
		expect(after([{ type: "leave" }], waiting).opens).toBeNull();
		expect(after([{ type: "press" }], waiting).opens).toBeNull();
	});

	test("a name with more steps, and a line, open nothing by themselves", () => {
		const many: Source = { ...name, targets: [first, second] };
		expect(after([enter(many)]).opens).toBeNull();
		expect(after([enter({ ...name, kind: "line" })]).opens).toBeNull();
	});
});

describe("closing a preview", () => {
	const open = after([enter(name), { type: "opened" }]);

	test("it closes after a leave, but not when the pointer goes into it or back", () => {
		const leaving = after([{ type: "leave" }], open);
		expect(leaving.preview).not.toBeNull();
		expect(leaving.closes).not.toBeNull();
		expect(after([{ type: "enterPreview" }], leaving).closes).toBeNull();
		expect(after([enter(name)], leaving).closes).toBeNull();
		expect(after([{ type: "closed" }], leaving).preview).toBeNull();
	});

	test("another line does not keep it open", () => {
		const other: Source = { kind: "line", line: "a:9", targets: [second] };
		const leaving = after([{ type: "leave" }], open);
		expect(after([enter(other)], leaving).closes).toBe(leaving.closes);
	});
});

describe("the list", () => {
	const opened = after([
		{ type: "openList", list },
		enter(option(first)),
		{ type: "opened" },
	]);

	test("an option opens its preview, and the list stays", () => {
		expect(opened).toMatchObject({ list, preview: { stepId: "s1" } });
	});

	test("the pointer can go over another option, or the line, into the preview", () => {
		const passing = after([enter(option(second))], opened);
		expect(passing).toMatchObject({
			opens: { ms: 150 },
			closes: null,
			preview: { stepId: "s1" },
		});
		// Each move starts the time again.
		expect(after([enter(option(second))], passing).opens).not.toBe(
			passing.opens,
		);
		const inside = after([{ type: "enterPreview" }], passing);
		expect(inside).toMatchObject({ opens: null, preview: { stepId: "s1" } });
		const line: Source = { kind: "line", line: "a:1", targets: list.targets };
		expect(after([enter(line)], opened).closes).toBeNull();
		expect(
			after([enter(option(second)), { type: "opened" }], opened),
		).toMatchObject({ list, preview: { stepId: "s2" } });
	});

	test("Escape closes the preview first, and then the list with all of it", () => {
		const first = after([{ type: "closePreview" }], opened);
		expect(first).toMatchObject({ list, preview: null });
		expect(after([{ type: "closeList" }], opened)).toEqual(NOTHING);
	});
});

describe("what is strong and what glows", () => {
	test("a card makes its lines strong, and no card glows", () => {
		const state = after([enter(card)]);
		expect(isStrong(state, "a:1", [first])).toBe(true);
		expect(isStrong(state, "a:9", [first, second])).toBe(true);
		expect(isStrong(state, "a:1", [second])).toBe(false);
		expect(glowing(state)).toEqual([]);
	});

	test("a name makes only its own cards glow", () => {
		const state = after([enter(name)]);
		expect(glowing(state)).toEqual(["s1"]);
		expect(isStrong(state, "a:1", [first, second])).toBe(true);
		expect(isStrong(state, "a:9", [first])).toBe(false);
	});

	test("what is open stays strong when the pointer is on nothing", () => {
		const open = after([{ type: "openList", list }]);
		expect(glowing(open)).toEqual(["s1", "s2"]);
		const chosen = after(
			[enter(option(second)), { type: "opened" }, { type: "enterPreview" }],
			open,
		);
		expect(glowing(chosen)).toEqual(["s2"]);
	});
});

test("a store that ended opens nothing later", async () => {
	const store = createPointing();
	store.send(enter(card));
	const { opens } = store.get();
	expect(opens).not.toBeNull();
	store.end();
	await Bun.sleep((opens?.ms ?? 0) + 30);
	expect(store.get().preview).toBeNull();
});
