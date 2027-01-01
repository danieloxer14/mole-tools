import { afterEach, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import { openFlowsPage } from "../../../../../test/fakes/flowsPage";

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
const open = (groupsFlows = true) => {
	page = openFlowsPage({ flows: FLOWS }, { groupsFlows });
};
beforeEach(() => window.sessionStorage.clear());
afterEach(() => page.close());

const texts = (selector: string) =>
	[...document.querySelectorAll(selector)].map((each) => each.textContent);
const path = () =>
	[...document.querySelectorAll<HTMLElement>("[data-path-step]")].map(
		({ dataset }) => dataset.pathStep,
	);
const contexts = () =>
	page.find("[aria-label='What the flows do here']").textContent ?? "";
const pathStep = (id: string) => page.find(`[data-path-step="${id}"] button`);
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

test("without the experiment, each flow has its own tab and row", () => {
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
	page.press(page.find("button", "All 2 flows, with each visit"));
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
	page.press(page.find("button", "All 2 flows, with each visit"));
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

test("what is in no flow is text in the menu, and its one choice opens Code", async () => {
	page = openFlowsPage(
		{
			flows: FLOWS.slice(0, 2),
			leftOutFlows: [{ name: "Rename a note", reason: "limit" }],
		},
		{ groupsFlows: true },
	);
	expect(menu().getAttribute("aria-label")).toBe(
		"Flows, Save, 1 behaviour has no flow",
	);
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
