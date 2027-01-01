import { afterEach, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import {
	CONTENT,
	codeLink,
	openFlowsPage,
	score,
	scored,
	span,
} from "../../../../../test/fakes/flowsPage";
import type { FlowsHost } from "./context";

let page: ReturnType<typeof openFlowsPage>;
const open = (host?: Partial<FlowsHost>) => {
	page = openFlowsPage(
		{
			links: [
				...CONTENT.links,
				// Far from the flow: only the clock calls it.
				codeLink(span("clock.ts", 1, "stamp"), span("lonely.ts", 1, "alone")),
			],
		},
		host,
	);
};
beforeEach(() => window.sessionStorage.clear());
afterEach(() => page.close());

const all = (selector: string) => [
	...document.querySelectorAll<HTMLElement>(selector),
];
const nodes = () => all("[data-graph-node]").map((n) => n.dataset.graphNode);
const node = (id: string) =>
	page.find(`[data-graph-node="${id}"] [data-open-step]`);
const words = () => all("[data-link-words]").map((each) => each.textContent);
const places = () =>
	all("[data-graph-node]").map(({ style }) => [style.left, style.top]);
/** The graph is small, so it starts with every step. */
const foldAll = () => page.press(page.find("button", "Fold the linked steps"));
const openInGraph = () => page.find("[aria-current=step][data-open-step]");

test("G changes between code and graph, and the app remembers it", () => {
	open();
	page.key("g");
	expect(nodes()).toEqual(["button", "store", "text", "menu", "clock"]);
	expect(page.find("button", "Graph").getAttribute("aria-pressed")).toBe(
		"true",
	);
	page.close();
	open();
	expect(nodes()).toHaveLength(5);
	page.press(page.find("button", "Graph"));
	expect(nodes()).toEqual([]);
});

test("the code stays under the graph, but nobody can reach it", () => {
	open();
	const code = page.find("[aria-label='Open step']");
	page.key("g");
	expect(page.find("[aria-label='Open step']")).toBe(code);
	expect(code.closest("[inert]")).not.toBeNull();
	page.key("g");
	expect(page.find("[aria-label='Open step']")).toBe(code);
	expect(code.closest("[inert]")).toBeNull();
});

test("a node opens the code of its step, and Back returns from it", () => {
	open();
	page.key("g");
	const before = places();
	page.press(node("clock"));
	expect(nodes()).toEqual([]);
	expect(page.step()).toContain("Step clock");
	page.key("g");
	expect(openInGraph()).toBe(node("clock"));
	expect(node("button").className).toContain("ring-came-from");
	expect(places()).toEqual(before);
	page.key("b");
	expect(openInGraph()).toBe(node("button"));
	expect(page.has("[data-came-from]")).toBe(false);
});

test("Next and the tabs stay in the graph, and N, V and X do nothing there", () => {
	open();
	page.key("g");
	page.key("j");
	expect(openInGraph()).toBe(node("store"));
	for (const key of ["n", "v", "x"]) page.key(key);
	page.press(page.find("button", "Viewed, next"));
	expect(page.seen.viewed).toEqual([]);
	expect(openInGraph()).toBe(node("store"));
	page.press(page.find("[role=tab]", "Choose"));
	expect(nodes()).toContain("menu");
	expect(openInGraph()).toBe(node("menu"));
});

test("the folds stay after a look at the code", () => {
	open();
	page.key("g");
	foldAll();
	expect(nodes()).toEqual(["button", "store", "text"]);
	page.key("g");
	page.key("g");
	expect(nodes()).toEqual(["button", "store", "text"]);
	page.press(page.find("[data-graph-node='store'] [data-fold=needs]"));
	expect(nodes()).toEqual(["button", "store", "text", "clock"]);
});

test("a node says its links, mark and importance to a screen reader", () => {
	open({
		importance: scored(score("store.ts", 5)),
	});
	page.key("j");
	page.key("v");
	page.key("g");
	const spoken = node("store").getAttribute("aria-description");
	expect(spoken).toBe(
		"Stop 2. store.ts. Called by 1. Calls 3. Calls 4. Called by 6. Viewed. 1 test. Importance 5 of 5: Because",
	);
	expect(node("store").className).toContain("border-viewed");
});

test("the words of a link are read from the node in focus", () => {
	open();
	page.key("g");
	foldAll();
	expect(words()).toEqual(["Calls", "Calls"]);
	act(() => node("store").focus());
	expect(words()).toEqual(["Called by", "Calls"]);
	act(() => node("store").blur());
	expect(words()).toEqual(["Calls", "Calls"]);
});

test("the graph says where the open step is when it does not show it", () => {
	open();
	page.key("j");
	page.press(page.find("[data-card='clock'] [data-open-step]"));
	page.key("g");
	foldAll();
	expect(page.find("[role=status]").textContent).toContain(
		"The open step 4 is folded at 2.",
	);
	page.press(page.find("[role=status] button"));
	expect(document.activeElement).toBe(node("clock"));
	page.key("g");
	page.press(page.find("[data-card='lonely'] [data-open-step]"));
	page.key("g");
	expect(page.find("[role=status]").textContent).toContain("not in this graph");
});

test("the arrow keys go to the next node, and Tab stops at one node", () => {
	open();
	page.key("g");
	foldAll();
	const inFocus = () =>
		document.activeElement?.closest<HTMLElement>("[data-graph-node]")?.dataset
			.graphNode;
	const arrow = (key: string) =>
		page.key(key, document.activeElement ?? undefined);
	act(() => node("button").focus());
	arrow("ArrowRight");
	expect(inFocus()).toBe("store");
	expect(all("[data-graph-node] [tabindex='0'][data-open-step]")).toHaveLength(
		1,
	);
	arrow("ArrowLeft");
	arrow("ArrowLeft");
	expect(inFocus()).toBe("button");
});

test("back in the code, the keyboard has a place", () => {
	open();
	page.key("g");
	act(() => node("store").focus());
	page.key("g", node("store"));
	expect(document.activeElement).toBe(page.find("[aria-label='Open step']"));
});

test("a preview closes when the graph opens", async () => {
	open();
	page.key("j");
	page.pointAt(page.card("clock"));
	await page.wait(450);
	expect(page.has("[data-preview]")).toBe(true);
	page.key("g");
	expect(page.has("[data-preview]")).toBe(false);
	expect(page.has(".link-shade")).toBe(false);
	await page.wait(600);
	expect(page.has("[data-preview]")).toBe(false);
});
