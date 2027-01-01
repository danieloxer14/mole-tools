import { afterEach, beforeEach, expect, test } from "bun:test";
import {
	CONTENT,
	codeLink,
	openFlowsPage,
	score,
	scored,
	span,
} from "../../../../../test/fakes/flowsPage";
import { linkLines, shortPaths } from "./link-lines";
import { buildModel } from "./model";

const cleanups: (() => void)[] = [];
beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});
function open(...input: Parameters<typeof openFlowsPage>) {
	const page = openFlowsPage(...input);
	cleanups.push(page.close);
	return page;
}

test("the sides have the callers and the needed code, and a card starts at the line of the link", () => {
	const { key, find, card } = open();
	key("j");
	expect(find("section", "Who needs this").textContent).toContain(
		"Who needs this (2)",
	);
	expect(find("section", "What it needs").textContent).toContain(
		"What it needs (2)",
	);
	expect(card("button").textContent).toContain("Called by");
	expect(card("button").querySelector("tr")?.textContent).toBe(
		'+export const press = () => save("a");',
	);
	// The PR did not change the declaration, so the card shows the changed line.
	expect(card("clock").textContent).toContain("Calls");
});

test("a card opens its step at the link, and Back returns to a card that says so", () => {
	const { key, card, press, step, find, has } = open();
	key("j");
	press(card("menu"));
	expect(step()).toContain("Step menu");
	// The other end of the link is strong.
	expect(has(".link-label[data-link-active]")).toBe(true);
	expect(card("store").textContent).toContain("Came from");
	press(find("button", "Back"));
	expect(step()).toContain("Step store");
	expect(has(".link-label[data-link-active]")).toBe(false);
});

test("the checkbox of a card changes the mark, and does not open the step", () => {
	const { key, card, press, step, seen } = open();
	key("j");
	const box = card("menu").querySelector("label");
	if (!box) throw new Error("No checkbox");
	press(box);
	expect(seen.viewed).toEqual([[["menu"], true]]);
	expect(step()).toContain("Step store");
	expect(card("menu").className).toContain("border-viewed");
});

test("a name and a label with one step open it, with the mouse and the keyboard", () => {
	const { key, name, label, press, step } = open();
	press(name("button.ts", 1, "save"));
	expect(step()).toContain("Step store");
	key("b");
	key("Enter", name("button.ts", 1, "save"));
	expect(step()).toContain("Step store");
	key(" ", name("store.ts", 2, "stamp"));
	expect(step()).toContain("Step clock");
	press(label("clock.ts", 1));
	expect(step()).toContain("Step store");
});

test("a drag over a name selects its text and opens nothing", () => {
	const { name, pointer, step } = open();
	const save = name("button.ts", 1, "save");
	pointer("mousedown", save, { clientX: 10 });
	pointer("click", save, { clientX: 40, detail: 1 });
	expect(step()).toContain("Step button");
	pointer("mousedown", save, { clientX: 10 });
	pointer("click", save, { clientX: 12, detail: 1 });
	expect(step()).toContain("Step store");
});

test("a name with more steps has a list with the relation, the file and the importance", async () => {
	const { key, name, press, find, step, wait, pointAt, card } = open(
		{},
		{
			importance: scored(score("menu.ts", 5)),
		},
	);
	key("j");
	press(name("store.ts", 1, "save"));
	await wait(10);
	const option = find("[role=menuitem]", "Step menu");
	expect(option.textContent).toContain("Called by");
	expect(option.textContent).toContain("menu.ts");
	expect(option.textContent).toContain("Importance 5/5");
	pointAt(option);
	const glows = (id: string) => card(id).className.includes("--link-glow");
	expect([glows("menu"), glows("button")]).toEqual([true, false]);
	press(option);
	expect(step()).toContain("Step menu");
	await wait(10);
	expect(document.querySelector("[role=menu]")).toBeNull();
});

test("a line makes its cards glow, a name only its own, and a card makes its lines strong", () => {
	const { key, find, name, card, pointAt, leave, has, label } = open();
	key("j");
	const glows = (id: string) => card(id).className.includes("--link-glow");
	const line = find('[data-link-line="store.ts:2"]');
	pointAt(line);
	expect([glows("text"), glows("clock"), glows("menu")]).toEqual([
		true,
		true,
		false,
	]);
	pointAt(name("store.ts", 2, "stamp"));
	expect([glows("text"), glows("clock")]).toEqual([false, true]);
	leave(line);
	expect(has(".link-label[data-link-active]")).toBe(false);
	pointAt(card("menu"));
	expect(label("store.ts", 1).hasAttribute("data-link-active")).toBe(true);
	expect(label("store.ts", 2).hasAttribute("data-link-active")).toBe(false);
	expect(glows("menu")).toBe(false);
});

test("a declaring line outside of the diff gets its own small part", async () => {
	const { key, wait, find, step } = open();
	key("j");
	key("j");
	expect(step()).toContain("Step text");
	await wait(20);
	expect(find('[data-link-line="text.ts:1"]').textContent).toContain(
		"export function clean",
	);
	expect(find('[data-link-line="text.ts:1"]').className).toContain(
		"diff-line-context",
	);
});

test("a step with no link hides the sides, and offers no other file", () => {
	const { find, step, text } = open({
		flows: [
			{
				id: "f1",
				name: "Alone",
				stops: ["lonely", "button"].map((step) => ({
					step,
					note: step,
					way: null,
				})),
			},
		],
	});
	expect(step()).toContain("Step lonely");
	expect(text()).toContain("No link was found from this step");
	expect(() => find("section", "Who needs this")).toThrow();
});

test("links between two tests are hidden at first", () => {
	const helper = codeLink(
		span("page.test.ts", 1, "open"),
		span("store.test.ts", 1, "save"),
	);
	const { byId } = buildModel({
		...CONTENT,
		links: [helper],
		flows: [],
		diff: [],
	});
	expect(byId.get("page.test")?.needs).toMatchObject([
		{ stepId: "store.test", betweenTests: true },
	]);
});

test("the words of a line count steps and places", () => {
	const labels = (links: typeof CONTENT.links) => {
		const { byId } = buildModel({ ...CONTENT, links, flows: [], diff: [] });
		const step = byId.get("store");
		if (!step) throw new Error("No step");
		return [...linkLines(step, "store.ts", (id) => id).values()].map(
			({ label }) => label,
		);
	};
	const [press, choose, clean] = CONTENT.links;
	if (!press || !choose || !clean) throw new Error("No links");
	expect(labels([press])).toEqual(["Called by button"]);
	expect(labels([press, choose])).toEqual(["Called by 2 steps"]);
	expect(labels([press, { ...choose, kind: "uses" } as typeof choose])).toEqual(
		["Used by 2 steps"],
	);
});

test("the list shows enough of the path to tell two files apart", () => {
	expect(
		Object.fromEntries(shortPaths(["a/b/x.ts", "a/c/x.ts", "a/y.ts"])),
	).toEqual({ "a/b/x.ts": "b/x.ts", "a/c/x.ts": "c/x.ts", "a/y.ts": "y.ts" });
});
