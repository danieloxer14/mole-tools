import { afterEach, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import { openFlowsPage } from "../../../../../test/fakes/flowsPage";
import type { LeftOutFlow } from "../../flows/schema";

const stops = (...visits: string[]) =>
	visits.map((visit) => {
		const [step = "", note = ""] = visit.split(": ");
		return { step, note, way: null };
	});
const FLOWS = [
	{
		id: "f1",
		name: "Save",
		stops: stops(
			"button: Press",
			"store: Asks",
			"text: Cleans",
			"store: Saved",
			"clock: Shows the time",
		),
	},
	{
		id: "f2",
		name: "Fail to save",
		stops: stops("menu: Choose", "store: Asks", "text: Cleans", "store: Lost"),
	},
	{ id: "f3", name: "Alone", stops: stops("lonely: Starts", "clock: Ends") },
];

let page: ReturnType<typeof openFlowsPage>;
const open = (groupsFlows = true, leftOutFlows: LeftOutFlow[] = []) => {
	page = openFlowsPage({ flows: FLOWS, leftOutFlows }, { groupsFlows });
};
beforeEach(() => window.sessionStorage.clear());
afterEach(() => page.close());

const texts = (selector: string) =>
	[...document.querySelectorAll(selector)].map((each) => each.textContent);
const path = () =>
	[...document.querySelectorAll<HTMLElement>("[data-graph-node]")].map(
		({ dataset }) => dataset.graphNode,
	);
const contexts = () =>
	page.find("[aria-label='What the flows do here']").textContent ?? "";
const pathStep = (id: string) => page.find(`[data-graph-node="${id}"] button`);
const menu = () => page.find("[aria-haspopup='menu'][aria-label^='Flows']");
const progress = () =>
	page.find("[role='progressbar']").getAttribute("aria-label") ?? "";
const openMenu = () =>
	act(async () => {
		menu().click();
		await Bun.sleep(0);
	});
const choose = async (name: string) => {
	await openMenu();
	page.press(page.find("[role='menuitemradio']", name));
};
const flowButton = (name: string) =>
	page.find("[aria-label='Follow one flow'] button", name);

test("with Grouped flows off, each flow has its own tab and row", () => {
	open(false);
	expect(texts("[data-tab]")).toEqual(["Save", "Fail to save", "Alone"]);
	expect(path()).toEqual([]);
	expect(page.has("[aria-label='What the flows do here']")).toBe(false);
});

test("a group has one tab, and each step one time", () => {
	open();
	expect(texts("[data-tab]")).toEqual([]);
	expect(menu().getAttribute("aria-label")).toBe("Flows, Save");
	expect(path()).toEqual(["button", "menu", "store", "text", "clock"]);
	expect(progress()).toBe(
		"Step 1 of 5, in column 1 of 4. 5 of 5 steps left in this group.",
	);
});

test("Viewed, next goes through the group one time, and then to the next tab", () => {
	open();
	for (const _ of path()) page.key("n");
	expect(page.seen.viewed.map(([ids]) => ids[0])).toEqual([
		"button",
		"menu",
		"store",
		"text",
		"clock",
	]);
	expect(page.step()).toContain("Step lonely");
});

test("a step says what each flow does there, and all visits with one press", () => {
	open();
	page.press(pathStep("store"));
	expect(contexts()).toContain("Saved");
	expect(contexts()).toContain("Lost");
	expect(contexts()).not.toContain("Asks");
	page.press(page.find("button", "All 4 visits"));
	expect(contexts()).toContain("Asks");
	expect(contexts()).toContain("Stop 4 of 5");
	page.key("j");
	expect(contexts()).toContain("Stop 3 of 4");
});

test("one flow of the group keeps its own order, notes and counter", () => {
	open();
	page.press(pathStep("store"));
	page.press(flowButton("Fail to save"));
	expect(page.step()).toContain("Step store");
	expect(progress()).toContain("Stop 2 of 4");
	expect(contexts()).toContain("Asks");
	expect(contexts()).not.toContain("Saved");
	expect(pathStep("store").textContent).toContain("2·4");
	page.key("j");
	page.key("j");
	expect(page.step()).toContain("Step store");
	expect(progress()).toContain("Stop 4 of 4");
	expect(pathStep("store").textContent).toContain("Lost");
	page.press(page.find("button", "Whole group"));
	expect(progress()).toContain("Step 3 of 5");
});

test("a step outside of the followed flow is a side trip, and Back returns", () => {
	open();
	page.press(flowButton("Fail to save"));
	expect(page.step()).toContain("Step menu");
	page.press(pathStep("clock"));
	expect(page.step()).toContain("Step clock");
	expect(page.text()).toContain("Return to");
	expect(contexts()).toContain("Shows the time");
	page.key("b");
	expect(page.step()).toContain("Step menu");
	page.key("b");
	expect(page.step()).toContain("Step button");
	expect(progress()).toContain("Step 1 of 5");
});

test("the line of a way opens the step that has it", () => {
	open();
	page.press(pathStep("store"));
	page.press(page.find("button", "All 4 visits"));
	page.press(
		page.find("[aria-label='What the flows do here'] button", "line 1"),
	);
	expect(page.step()).toContain("Step button");
});

test("a card has a place for each flow, and the number of its descriptions", () => {
	open();
	expect(pathStep("store").textContent).toContain("AB");
	expect(
		pathStep("store").querySelector("[aria-label='3 descriptions']"),
	).not.toBeNull();
	expect(pathStep("menu").textContent).toContain("·B");
});

test("the Graph button shows the same path large, and a card opens its code", () => {
	open();
	const small = path();
	page.key("g");
	expect(path()).toEqual(small);
	expect(pathStep("store").textContent).toContain("store.ts");
	for (const note of ["Asks", "Saved", "Lost"])
		expect(pathStep("store").textContent).toContain(note);
	page.press(pathStep("store"));
	expect(page.find("button", "Graph").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(page.step()).toContain("Step store");
	expect(path()).toEqual(small);
});

test("the large path also shows a flow with no group", async () => {
	open();
	await choose("Alone");
	expect(path()).toEqual([]);
	page.key("g");
	expect(path()).toEqual(["lonely", "clock"]);
	expect(pathStep("lonely").textContent).toContain("Starts");
});

test("the menu has every flow below its group, and opens a group with one flow", async () => {
	open();
	await openMenu();
	expect(texts("[role='menuitemradio']")).toEqual([
		"Save2 flows5 of 5 left",
		"A Save4 of 4 left",
		"B Fail to save3 of 3 left",
		"Alone2 of 2 left",
	]);
	page.press(page.find("[role='menuitemradio']", "B Fail to save"));
	expect(progress()).toContain("Stop 1 of 4");
	expect(path()).toHaveLength(5);
});

const LEFT_OUT: LeftOutFlow[] = [{ name: "Rename a note", reason: "limit" }];

test("the menu button says that something has no flow, until the menu was opened", async () => {
	open(true, LEFT_OUT);
	const name = () => menu().getAttribute("aria-label");
	expect(name()).toBe("Flows, Save, 1 behaviour has no flow");
	await openMenu();
	expect(name()).toBe("Flows, Save");
	page.close();
	open(true, LEFT_OUT);
	expect(name()).toBe("Flows, Save");
	page.close();
	// The flows of another build have their own list.
	window.sessionStorage.setItem("flows-menu", "b0");
	open(true, LEFT_OUT);
	expect(name()).toContain("1 behaviour has no flow");
});

test("turning Grouped flows on keeps the stop, and the flow is followed", () => {
	open(false);
	page.key("v");
	for (const _ of [1, 2, 3]) page.key("j");
	page.setHost({ groupsFlows: true });
	expect(page.step()).toContain("Step store");
	expect(progress()).toBe("Stop 4 of 5. 3 of 4 steps left in this flow.");
	expect(path()).toHaveLength(5);
	page.key("b");
	expect(page.step()).toContain("Step text");
});

test("turning Grouped flows off keeps the step, in the first flow that has it", () => {
	open();
	page.key("n");
	page.setHost({ groupsFlows: false });
	expect(page.step()).toContain("Step menu");
	expect(page.text()).toContain("Stop 1 of 4");
	expect(texts("[data-tab][aria-selected=true]")).toEqual(["Fail to save"]);
	page.key("b");
	expect(page.step()).toContain("Step button");
	expect(page.text()).toContain("3 of 4 steps left in this flow");
});

test("turning Grouped flows off keeps a side trip and the graph", () => {
	open();
	page.press(pathStep("store"));
	page.press(page.find("[data-card='clock'] [data-open-step]"));
	expect(page.text()).toContain("Return to");
	const step = page.step();
	page.key("g");
	page.setHost({ groupsFlows: false });
	expect(page.step()).toBe(step);
	expect(page.text()).toContain("Return to");
	expect(page.find("button", "Graph").getAttribute("aria-pressed")).toBe(
		"true",
	);
});

test("the place also stays when Grouped flows changes while Flows is closed", () => {
	open();
	page.press(pathStep("text"));
	page.close();
	open(false);
	expect(page.step()).toContain("Step text");
	expect(page.text()).toContain("Stop 3 of 5");
	page.close();
	open();
	expect(page.step()).toContain("Step text");
	expect(progress()).toContain("Stop 3 of 5");
});

test("what is in no flow is text in the menu, and its one choice opens Code", async () => {
	open(true, LEFT_OUT);
	await openMenu();
	const item = page.find("[role='menuitem']", "Open Code");
	const about = document.getElementById(
		item.getAttribute("aria-describedby") ?? "",
	);
	expect(about?.textContent).toContain("smaller change");
	expect(about?.textContent).toContain("Rename a note");
	expect(about?.querySelector("[role^='menuitem']")).toBeNull();
	page.press(item);
	expect(page.seen.openedInCode).toBe(1);
});
