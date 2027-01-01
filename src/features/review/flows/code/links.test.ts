import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CodeFacts, CodeSpan } from "../schema";
import { type AnalysedStep, lineOwners, linkSteps } from "./step-links";
import { createTypeScriptGraph } from "./typescript-graph";

const FILES: Record<string, string> = {
	"tsconfig.json": `{
	"extends": "@missing/config",
	"compilerOptions": { "paths": { "@app/*": ["./src/*"] } }
}`,
	"src/lamp.ts": `export type Lamp = {
	turn: (on: boolean) => void;
	name: string;
};
export function createLamp(): Lamp {
	const turn = (on: boolean) => send(on);
	return { turn, name: "desk" };
}
function send(on: boolean) {
	return on;
}
`,
	// Another `turn`, which must not get a link.
	"src/page.ts": `export function turn() {}
`,
	"src/button.tsx": `import { useState } from "missing-package";
import type { Lamp } from "@app/lamp";
export function Button({ turn }: Lamp) {
	useState(0);
	return <button onClick={() => turn(true)} />;
}
export function Panel({ lamp }: { lamp: Lamp }) {
	return <Button {...lamp} />;
}
`,
	"src/switch.ts": `export interface Switch {
	flip(): void;
	stop(): void;
	label: string;
}
`,
	"src/wall.ts": `import type { Switch } from "./switch";
function flipWall() {}
export const wall: Switch = { flip: flipWall, stop() {}, label: "" };
export const door: Switch = { flip: flipWall, stop() {}, label: "" };
`,
	"src/__tests__/switch.test.ts": `import type { Switch } from "../switch";
const fake: Switch = { flip() {}, stop() {}, label: "" };
`,
	"src/__tests__/lamp.test.ts": `import { createLamp } from "../lamp";
createLamp().turn(true);
`,
	"src/old-caller.ts": `import { createLamp } from "@app/lamp";
export const lamp = createLamp();
`,
};
const CHANGED = [
	"src/lamp.ts",
	"src/button.tsx",
	"src/switch.ts",
	"src/__tests__/lamp.test.ts",
];
let root: string;

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "flows-links-"));
	for (const [path, text] of Object.entries(FILES))
		await Bun.write(join(root, path), text);
});
afterAll(() => rm(root, { recursive: true, force: true }));

type Lines = [path: string, startLine: number, endLine: number];
const step = (
	id: string,
	ranges: Lines[],
	source: AnalysedStep["source"] = "agent",
): AnalysedStep => ({
	id,
	source,
	ranges: ranges.map(([path, startLine, endLine]) => ({
		path,
		side: "new",
		startLine,
		endLine,
	})),
});
const factsOf = (
	steps: AnalysedStep[],
	{ folder = root, paths = Object.keys(FILES), changed = CHANGED } = {},
) =>
	linkSteps(
		steps,
		lineOwners(steps),
		createTypeScriptGraph(folder, paths, changed),
	);
const short = ({ links }: Pick<CodeFacts, "links">) =>
	links.map(({ from, kind, to }) => `${from} ${kind} ${to}`).sort();

const CONTRACT = step("contract", [["src/lamp.ts", 1, 4]]);
const CREATE = step("create", [["src/lamp.ts", 5, 8]]);

test("links steps through aliases, members, components and tests, without packages", () => {
	const facts = factsOf([
		CONTRACT,
		CREATE,
		step("send", [["src/lamp.ts", 9, 11]]),
		step("button", [["src/button.tsx", 3, 6]]),
		step("panel", [["src/button.tsx", 7, 9]]),
		step("test", [["src/__tests__/lamp.test.ts", 1, 2]]),
		step("other", [["src/page.ts", 1, 1]]),
	]);

	expect(short(facts)).toEqual([
		"button calls contract",
		"create calls send",
		"create uses contract",
		"panel calls button",
		"panel uses contract",
		"test tests contract",
		"test tests create",
	]);
	expect(facts.links.find(({ to }) => to === "send")).toMatchObject({
		source: "code",
		proof: {
			from: { path: "src/lamp.ts", line: 6 },
			to: { path: "src/lamp.ts", line: 9 },
			name: "send",
		},
	});
	expect(facts.outsideUses).toEqual([
		{
			step: "create",
			from: { path: "src/old-caller.ts", line: 2 },
			name: "createLamp",
		},
	]);
});

test("code with its own test in the same step is code, and not a test", () => {
	const facts = factsOf([
		CREATE,
		step("panel", [
			["src/old-caller.ts", 1, 2],
			["src/__tests__/lamp.test.ts", 1, 2],
		]),
	]);
	expect(short(facts)).toEqual(["panel calls create"]);
});

test("keeps every place of a link, and each one only once", () => {
	const { links } = factsOf([CONTRACT, CREATE]);
	const nameAt = ({ line, startColumn, endColumn }: CodeSpan) =>
		FILES["src/lamp.ts"]?.split("\n")[line - 1]?.slice(startColumn, endColumn);
	expect(
		links[0]?.proof.marks.map(({ from, declared }) => [
			from.line,
			nameAt(from),
			declared.line,
			nameAt(declared),
		]),
	).toEqual([
		[5, "Lamp", 1, "Lamp"],
		[7, "turn", 2, "turn"],
		[7, "name", 3, "name"],
	]);
	expect(links[0]?.proof.places).toBe(3);
});

test("finds the code behind a function member of a type, also in unchanged code", () => {
	const { implementations } = factsOf([
		CONTRACT,
		step("plate", [["src/switch.ts", 1, 5]]),
	]);
	const place = (path: string, line: number) => ({
		path,
		startLine: line,
		endLine: line,
		isCode: true,
	});
	expect(
		implementations.map(({ step, name, places }) => [step, name, places]),
	).toEqual([
		// `return { turn }` leads to the function, and not to that line.
		["contract", "turn", [place("src/lamp.ts", 6)]],
		// Both objects give the same function, and the false one of a test is not here.
		["plate", "flip", [place("src/wall.ts", 2)]],
		["plate", "stop", [place("src/wall.ts", 3), place("src/wall.ts", 4)]],
	]);
});

test("links to an old function only when one step changed it, and never to an old type", () => {
	const TEST = step("test", [["src/__tests__/lamp.test.ts", 2, 2]]);
	const inTwoSteps = short(
		factsOf([
			step("first", [["src/lamp.ts", 6, 6]]),
			step("second", [["src/lamp.ts", 7, 7]]),
			step("field", [["src/lamp.ts", 3, 3]]),
			step("panel", [["src/button.tsx", 7, 7]]),
			TEST,
		]),
	);
	expect(inTwoSteps).not.toContain("test tests first");
	expect(inTwoSteps).not.toContain("panel uses field");

	const inOneStep = factsOf([step("body", [["src/lamp.ts", 6, 7]]), TEST]);
	expect(short(inOneStep)).toEqual(["test tests body"]);
	// The changed line proves the link, and the page marks the unchanged declaration.
	expect(inOneStep.links[0]?.proof).toMatchObject({
		to: { path: "src/lamp.ts", line: 6 },
		marks: [
			{
				from: { path: "src/__tests__/lamp.test.ts", line: 2 },
				declared: { path: "src/lamp.ts", line: 5, startColumn: 16 },
			},
		],
	});
});

test('"Other changes" has no links, and is not unchanged code either', () => {
	const facts = factsOf([
		CREATE,
		step("rest", [["src/old-caller.ts", 1, 2]], "rest"),
	]);
	expect(facts.links).toEqual([]);
	expect(facts.outsideUses.map(({ from }) => from.path)).toEqual([
		"src/__tests__/lamp.test.ts",
	]);
});

test("reads a repo with a dead link, a folder named like a file, and installed packages", async () => {
	const folder = await mkdtemp(join(tmpdir(), "flows-odd-repo-"));
	try {
		await Bun.write(
			join(folder, "a.ts"),
			`import { ring } from "bell";
import { knock } from "./b";
export const both = () => ring(knock());
`,
		);
		await Bun.write(join(folder, "b.ts"), "export const knock = () => 1;\n");
		await Bun.write(
			join(folder, "node_modules/bell/index.ts"),
			"export const ring = (count: number) => count;\n",
		);
		await symlink("gone.ts", join(folder, "dead.ts"));
		await mkdir(join(folder, "bell.js"));
		const facts = factsOf(
			[
				step("both", [["a.ts", 1, 3]]),
				step("knock", [["b.ts", 1, 1]]),
				step("package", [["node_modules/bell/index.ts", 1, 1]]),
			],
			{
				folder,
				paths: ["a.ts", "b.ts", "dead.ts", "bell.js"],
				changed: ["a.ts", "b.ts"],
			},
		);
		expect(short(facts)).toEqual(["both calls knock"]);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});
