import { afterEach, beforeEach, expect, test } from "bun:test";
import {
	openFlowsPage,
	score,
	scored,
} from "../../../../../test/fakes/flowsPage";

let page: ReturnType<typeof openFlowsPage>;
const open = (...args: Parameters<typeof openFlowsPage>) => {
	page = openFlowsPage(...args);
	return page;
};
beforeEach(() => window.sessionStorage.clear());
afterEach(() => page.close());

/** The clock is reachable from the store. Nothing leads to the lonely step. */
const SCORES = scored(
	score("lonely.ts", 4),
	score("clock.ts", 5),
	score("page.test.ts", 5),
	score("store.ts", 5),
);
const NAME = "Other important changes";
const row = () =>
	[...document.querySelectorAll(`ol[aria-label="${NAME}"] li`)].map((each) =>
		each.textContent?.trim(),
	);
const lastTab = () => page.find("[role=tab]", NAME);
const hasTab = () =>
	[...document.querySelectorAll("[role=tab]")].some((each) =>
		each.textContent?.includes(NAME),
	);

test("the last tab has the important changes of no flow, with the reachable ones in a fold", () => {
	const { press, text, step, key, find } = open({}, { importance: SCORES });
	press(lastTab());
	expect(row()).toEqual([
		"7 Step page.test",
		"6 Step lonely",
		"1 more that a card leads to, 1 left",
	]);
	expect(text()).toContain("Change 1 of 2");
	expect(text()).toContain("2 of 2 left here");
	expect(step()).toContain("Step page.test");
	press(find("button", "1 more that a card leads to"));
	expect(row()).toHaveLength(4);
	expect(text()).toContain("Change 1 of 3");
	key("j");
	key("j");
	expect(step()).toContain("Step clock");
	key("n");
	expect(text()).toContain("1 more that a card leads to, all viewed");
	expect(page.seen.viewed).toEqual([[["clock"], true]]);
	// It is the end.
	expect(step()).toContain("Step clock");
});

test("Next after the last flow opens it, and there is no graph for it", () => {
	const { key, step, find, has } = open({}, { importance: SCORES });
	key("g");
	page.press(find("[role=tab]", "Choose"));
	key("j");
	expect(find("button[aria-keyshortcuts=J]").textContent).toBe("Other changes");
	expect(has("[data-graph-node]")).toBe(true);
	key("j");
	expect(step()).toContain("Step page.test");
	expect(has("[data-graph-node]")).toBe(false);
	expect(find("button", "Graph").getAttribute("aria-disabled")).toBe("true");
	key("g");
	expect(has("[data-graph-node]")).toBe(false);
	key("b");
	expect(has("[data-graph-node]")).toBe(true);
});

test("a side trip from the list says where it returns to", () => {
	const { press, find, key, step } = open({}, { importance: SCORES });
	press(lastTab());
	press(find("button", "1 more that a card leads to"));
	key("j");
	key("j");
	press(page.find("[data-card='store'] [data-open-step]"));
	expect(step()).toContain("Step store");
	expect(find("button[aria-keyshortcuts=K]").textContent).toBe("Return to 4");
	key("k");
	expect(step()).toContain("Step clock");
});

test("it says that it waits for the scores, and fills in when they come", () => {
	const { text, step, key, setHost } = open(
		{},
		{ importance: { ...SCORES, status: "running", files: [] } },
	);
	expect(hasTab()).toBe(false);
	expect(text()).toContain(`${NAME}: waiting for the scores`);
	expect(text()).toContain("3 changes are in no flow");
	key("j");
	setHost({ importance: SCORES });
	expect(hasTab()).toBe(true);
	expect(step()).toContain("Step store");
	expect(text()).not.toContain("waiting");
	expect(text()).not.toContain("only in Code");
});

test("failed scores have Retry, and no tab", () => {
	let retries = 0;
	const { text, press, find } = open(
		{},
		{
			importance: {
				status: "failed",
				files: [],
				canRetry: true,
				retry: () => retries++,
			},
		},
	);
	expect(hasTab()).toBe(false);
	expect(text()).toContain(`${NAME}: the scores failed`);
	press(find("button", "Retry"));
	expect(retries).toBe(1);
});

test("with no important change there is no tab, only a way to Code", () => {
	const { press, find, seen } = open({}, { importance: scored() });
	expect(hasTab()).toBe(false);
	press(find("button", "3 smaller changes are only in Code"));
	expect(seen.openedInCode).toBe(1);
});

test("the open step stays when its score goes down, until the user leaves it", () => {
	const { press, setHost, key, step } = open({}, { importance: SCORES });
	press(lastTab());
	key("j");
	expect(step()).toContain("Step lonely");
	setHost({ importance: scored(score("page.test.ts", 5)) });
	expect(step()).toContain("Step lonely");
	expect(row()).toEqual(["7 Step page.test", "6 Step lonely"]);
	key("k");
	expect(row()).toEqual(["7 Step page.test"]);
});

test("with no flow, the view opens on the list when the scores are ready", () => {
	const { text, setHost, step } = open(
		{ flows: [], leftOutFlows: [{ name: "Print", reason: "gaps" }] },
		{ importance: { ...SCORES, status: "running", files: [] } },
	);
	expect(text()).toContain("This PR has no flows.");
	expect(text()).toContain("Print: too many links were not found");
	expect(text()).toContain("The importance scores are not ready yet.");
	// There is no step, so the keys mark nothing.
	page.key("n");
	page.key("v");
	expect(page.seen.viewed).toEqual([]);
	setHost({ importance: SCORES });
	expect(text()).not.toContain("This PR has no flows.");
	expect(step()).toContain("Step store");
	expect(text()).toContain("Change 1 of 4");
});

test("the place in the list is the same after a reload", () => {
	const args = [{}, { importance: SCORES }] as const;
	open(...args);
	page.press(lastTab());
	page.press(page.find("button", "1 more that a card leads to"));
	page.key("j");
	page.key("j");
	page.close();
	open(...args);
	expect(page.step()).toContain("Step clock");
	expect(page.text()).toContain("Change 3 of 3");
	page.key("k");
	expect(page.text()).toContain("Change 2 of 3");
	page.close();
	open({}, { importance: { ...SCORES, status: "running", files: [] } });
	const counter = () => page.find("span", "Change 1 of 1");
	expect(counter().closest("[hidden]")).not.toBeNull();
	page.setHost({ importance: SCORES });
	expect(page.text()).toContain("Change 2 of 2");
});
