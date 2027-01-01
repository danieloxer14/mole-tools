import { afterEach, beforeEach, expect, test } from "bun:test";
import {
	CONTENT,
	codeLink,
	openFlowsPage,
	span,
} from "../../../../../test/fakes/flowsPage";
import type { FlowsContent, StepLink } from "../../flows/schema";
import { memberSections } from "./member-code";
import type { MemberCode } from "./model";

const cleanups: (() => void)[] = [];
beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});
function open(change?: Partial<FlowsContent>) {
	const page = openFlowsPage(change);
	cleanups.push(page.close);
	return page;
}
const aiLink = (line: number | null): StepLink => ({
	from: "page.test",
	to: "store",
	kind: "tests",
	source: "ai",
	line: line === null ? null : { path: "store.ts", line },
});

test("a test is closed under its code, and X opens all of them and closes them again", () => {
	const { key, find, text, press, has } = open();
	key("j");
	const section = find("section", "Tests for this code");
	expect(section.textContent).toContain("2a Step store.test");
	expect(section.querySelector("table")).toBeNull();
	expect(find("[data-tests-toggle]").textContent).toBe("1");
	key("x");
	expect(section.querySelector("table")?.textContent).toContain(
		'test("saves a note"',
	);
	key("x");
	expect(section.querySelector("table")).toBeNull();
	press(find("[data-test='store.test'] button"));
	expect(has("[data-test] table")).toBe(true);
	expect(text()).toContain("1 of 1 left");
});

test("one press marks all tests of a step, and V marks the step alone", () => {
	const { key, find, press, seen, text } = open({
		links: [...CONTENT.links, aiLink(null)],
	});
	key("j");
	press(find("button", "Mark all 2 as viewed"));
	expect(seen.viewed).toEqual([[["store.test", "page.test"], true]]);
	expect(text()).toContain("All viewed");
	key("v");
	expect(seen.viewed.at(-1)).toEqual([["store"], true]);
});

test("a line says that only the AI has its link, and a press opens the test in its place", () => {
	const { key, label, press, step, has, find } = open({
		links: [...CONTENT.links.slice(0, 4), aiLink(2)],
	});
	key("j");
	expect(label("store.ts", 2).textContent).toContain("AI link: tested by 2a");
	press(label("store.ts", 2));
	press(find("[role=menuitem]", "Step page.test"));
	expect(step()).toContain("Step store");
	expect(has("[data-test='page.test'] table")).toBe(true);
});

test("a line of a test makes its row and the button glow, and the row makes its line strong", () => {
	const { key, find, name, pointAt, leave, label } = open({
		links: CONTENT.links.slice(4),
	});
	key("j");
	const glows = (on: Element) => on.className.includes("--link-glow");
	const row = find("[data-test='store.test'] button");
	pointAt(name("store.ts", 1, "save"));
	expect([glows(row), glows(find("[data-tests-toggle]"))]).toEqual([
		true,
		true,
	]);
	leave(name("store.ts", 1, "save"));
	pointAt(row);
	expect(label("store.ts", 1).hasAttribute("data-link-active")).toBe(true);
	expect(label("store.ts", 1).textContent).toContain("Tested by 1a");
});

test("other code that a test checks has a link to it", () => {
	const { key, find, press, step, has } = open({
		links: [
			...CONTENT.links,
			codeLink(
				span("store.test.ts", 1, "save"),
				span("text.ts", 1, "clean"),
				"tests",
			),
		],
	});
	key("j");
	key("j");
	expect(step()).toContain("Step text");
	press(find("[data-tests] button", "Step store.test"));
	expect(step()).toContain("Step store");
	expect(has("[data-test='store.test'] table")).toBe(true);
});

const member = (
	name: string,
	places: MemberCode["places"],
	isLinked = true,
): MemberCode => ({
	step: "a",
	name,
	member: { path: "a.ts", line: 1, startColumn: 0, endColumn: 1 },
	places,
	isLinked,
});
const code = (startLine: number, endLine: number, path = "a.ts") => ({
	path,
	startLine,
	endLine,
	isCode: true,
});

test("members that other steps use show their code first, and the others are folded", () => {
	const { sections, folded } = memberSections(
		[
			member("quiet", [code(1, 2)], false),
			...["one", "two", "three", "four", "five"].map((name, index) =>
				member(name, [code(10 * index + 10, 10 * index + 12)]),
			),
			member("alias", [code(10, 12)]),
		],
		"a.ts",
	);
	expect(sections.map(({ names }) => names)).toEqual([
		["one", "alias"],
		["two"],
		["three"],
		["four"],
	]);
	expect(folded).toEqual(["five", "quiet"]);
});

test("long code shows its start, and code that is not one place here is only named", () => {
	const long = member("long", [code(1, 60)]);
	expect(memberSections([long], "a.ts").sections).toMatchObject([
		{ endLine: 25, linesLeft: 35 },
	]);
	expect(
		memberSections([long], "a.ts", { whole: new Set(["1-60"]) }).sections,
	).toMatchObject([{ endLine: 60, linesLeft: 0 }]);
	const elsewhere = [
		member("far", [code(1, 2, "b.ts")]),
		member("many", [code(1, 2), code(5, 6)]),
		member("type", [{ ...code(1, 1), isCode: false }]),
	];
	expect(memberSections(elsewhere, "a.ts")).toMatchObject({
		sections: [],
		elsewhere: [{ name: "far" }, { name: "many" }, { name: "type" }],
	});
});

test("a step with a member also shows the code behind it, and names the step of this code", async () => {
	const { key, wait, find, press, step } = open({
		implementations: [
			{
				step: "store",
				name: "save",
				member: span("store.ts", 1, "save"),
				places: [code(1, 7, "text.ts")],
			},
			{
				step: "text",
				name: "clean",
				member: span("text.ts", 6, "text"),
				places: [code(1, 2, "text.ts")],
			},
		],
	});
	key("j");
	expect(find("section", "Open step").textContent).toContain(
		"Another file implements save: text.ts:1 3 Step text",
	);
	key("j");
	await wait(20);
	press(find("button", "Show the implementation of clean"));
	expect(step()).toContain("Step text");
	// The link shows the first line already, so it is not there two times.
	const lines = [
		...find("section", "Open step").querySelectorAll("tr.diff-line"),
	].map((row) => row.textContent);
	expect(lines.filter((line) => line?.includes("function clean"))).toHaveLength(
		1,
	);
});
