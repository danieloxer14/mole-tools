import { describe, expect, test } from "bun:test";
import type { HostDiscussion } from "../../../../ports/git-host";
import {
	type ParsedFileDiff,
	parseFileDiff,
} from "../../../../shared/diff-parse";
import type { AiLink, CodeLink, FlowStep } from "../../flows/schema";
import type { ImportanceFile } from "../../importance";
import type { Draft } from "../../state";
import {
	buildModel,
	buildStatus,
	countOutside,
	type StatusInput,
	stepsWithSpan,
	viewedCount,
} from "./model";

const lines = (
	path: string,
	startLine: number,
	endLine = startLine,
	side: "new" | "old" = "new",
) => ({ path, side, startLine, endLine });

const step = (id: string, ...ranges: FlowStep["ranges"]): FlowStep => ({
	id,
	source: "agent",
	title: id,
	texts: null,
	ranges,
	files: [],
});
const code = (id: string) => step(id, lines(`${id}.ts`, 1));
const testCode = (id: string) => step(id, lines(`${id}.test.ts`, 1));
const rest: FlowStep = { ...testCode("rest"), source: "rest" };

const link = (
	from: string,
	to: string,
	kind: CodeLink["kind"] = "calls",
): CodeLink => ({
	from,
	to,
	kind,
	source: "code",
	proof: {
		name: "run",
		from: { path: `${from}.ts`, line: 1 },
		to: { path: `${to}.ts`, line: 1 },
		places: 1,
		marks: [],
	},
});
const aiTest = (from: string, to: string): AiLink => ({
	from,
	to,
	kind: "tests",
	source: "ai",
	line: null,
});

const model = (steps: FlowStep[], links: (CodeLink | AiLink)[] = []) =>
	buildModel({
		steps,
		links,
		flows: [],
		outsideUses: [],
		implementations: [],
		diff: [],
	});
const labels = (...input: Parameters<typeof model>) =>
	Object.fromEntries(model(...input).steps.map(({ id, label }) => [id, label]));

const status = (steps: FlowStep[], change: Partial<StatusInput>) =>
	buildStatus(model(steps), {
		diff: [],
		viewed: {},
		importance: null,
		drafts: [],
		discussions: [],
		...change,
	});

describe("numbers", () => {
	test("code is in reading order, then tests with no code, then other changes", () => {
		const steps = [
			rest,
			testCode("free"),
			code("called"),
			code("caller"),
			testCode("unit"),
		];
		const { steps: views } = model(steps, [
			link("caller", "called"),
			link("unit", "called", "tests"),
		]);
		expect(views.map(({ id, label }) => [id, label])).toEqual([
			["caller", "1"],
			["called", "2"],
			["unit", "2a"],
			["free", "3"],
			["rest", "4"],
		]);
		expect(views.filter(({ isTest }) => isTest).map(({ id }) => id)).toEqual([
			"unit",
			"free",
		]);
	});

	test("a code step keeps its number when the agent finds the code of a test", () => {
		const steps = [
			testCode("first test"),
			code("b"),
			testCode("second test"),
			code("a"),
		];
		const links = [link("a", "b")];
		const before = labels(steps, links);
		const after = labels(steps, [
			...links,
			aiTest("first test", "b"),
			aiTest("second test", "a"),
		]);
		expect(before).toMatchObject({ a: "1", b: "2" });
		expect(after).toEqual({
			a: "1",
			"second test": "1a",
			b: "2",
			"first test": "2a",
		});
	});

	test("the 27th test of a step has two letters", () => {
		const tests = Array.from({ length: 27 }, (_, index) =>
			testCode(`t${index}`),
		);
		expect(
			labels(
				[code("a"), ...tests],
				tests.map(({ id }) => aiTest(id, "a")),
			),
		).toMatchObject({ t0: "1a", t25: "1z", t26: "1aa" });
	});
});

test("a test is under the first code that it tests, and other code knows it", () => {
	const { byId } = model(
		[
			code("code"),
			code("other"),
			testCode("unit"),
			testCode("page"),
			testCode("of a test"),
		],
		[
			aiTest("unit", "code"),
			aiTest("page", "code"),
			aiTest("page", "other"),
			aiTest("of a test", "unit"),
		],
	);
	expect(byId.get("code")).toMatchObject({
		host: null,
		tests: ["unit", "page"],
		alsoTestedBy: [],
	});
	expect(byId.get("page")).toMatchObject({ host: "code", label: "1b" });
	expect(byId.get("other")).toMatchObject({
		tests: [],
		alsoTestedBy: ["page"],
	});
	expect(byId.get("of a test")).toMatchObject({ host: null, label: "3" });
});

test("a flow keeps each stop with its own note and arrow, and counts a step one time", () => {
	const way = { path: "b.ts", line: 4 };
	const built = buildModel({
		steps: ["a", "b", "c", "outside"].map(code),
		links: [link("a", "b")],
		outsideUses: [],
		implementations: [],
		diff: [],
		flows: [
			{
				id: "f1",
				name: "Save",
				stops: [
					{ step: "a", note: "Press", way: null },
					{ step: "b", note: "Send", way: null },
					{ step: "a", note: "Show", way: null },
					{ step: "c", note: "Close", way },
				],
			},
		],
	});
	const [flow] = built.flows;
	expect(flow?.stops).toEqual([
		{ stepId: "a", note: "Press", way: null, arrival: null },
		{ stepId: "b", note: "Send", way: null, arrival: "call" },
		{ stepId: "a", note: "Show", way: null, arrival: "return" },
		{ stepId: "c", note: "Close", way, arrival: "ai" },
	]);
	const marks = buildStatus(built, {
		diff: [],
		viewed: { a: "2030-01-01", outside: "2030-01-01" },
		importance: null,
		drafts: [],
		discussions: [],
	});
	expect(viewedCount(flow?.stepIds ?? [], marks)).toEqual({
		viewed: 1,
		total: 3,
	});
});

describe("importance", () => {
	const steps = [
		step("low", lines("x.ts", 5, 6)),
		step("both", lines("x.ts", 20), lines("x.ts", 30)),
		step("deleted", lines("x.ts", 30, 30, "old")),
		step("other file", lines("y.ts", 30)),
	];
	const span = (startLine: number, endLine: number, score: 1 | 5) => ({
		side: "new" as const,
		startLine,
		endLine,
		score,
		reason: `Score ${score}`,
	});
	const importance: ImportanceFile[] = [
		{ path: "x.ts", spans: [span(30, 30, 5), span(6, 20, 1)] },
	];

	test("a step has the highest score of its own lines", () => {
		const byId = status(steps, { importance });
		const scores = steps.map(({ id }) => byId.get(id)?.importance);
		expect(scores).toEqual([
			{ score: 1, reason: "Score 1" },
			{ score: 5, reason: "Score 5" },
			null,
			null,
		]);
	});

	test("a new score says how many steps it changes", () => {
		expect(stepsWithSpan(model(steps), [], "x.ts", span(6, 20, 1))).toBe(2);
		expect(stepsWithSpan(model(steps), [], "x.ts", span(7, 19, 1))).toBe(0);
	});
});

describe("comments", () => {
	const steps = [
		step("new code", lines("new.ts", 3, 5)),
		step("old code", lines("old.ts", 3, 5, "old")),
	];

	test("a discussion counts at the step of its line", () => {
		const at = (
			newLine: number | null,
			oldLine: number | null,
		): HostDiscussion => ({
			id: `${newLine} ${oldLine}`,
			resolved: false,
			notes: [],
			position: { newPath: "new.ts", oldPath: "old.ts", newLine, oldLine },
		});
		const byId = status(steps, {
			discussions: [
				at(5, null),
				at(null, 3),
				at(null, 4),
				at(6, null),
				// A comment on the whole PR is on no line, so Code does not show it.
				{ ...at(null, null), position: null },
			],
		});
		expect(byId.get("new code")?.discussions).toBe(1);
		expect(byId.get("old code")?.discussions).toBe(2);
	});

	test("a draft counts until it is a discussion", () => {
		const draft = (change: Partial<Draft>): Draft => ({
			id: "d",
			body: "Why?",
			selection: lines("new.ts", 1, 3),
			filePath: "new.ts",
			status: "draft",
			error: null,
			postedDiscussionId: null,
			staleSince: null,
			...change,
		});
		const byId = status(steps, {
			drafts: [
				draft({}),
				draft({ status: "failed" }),
				draft({ status: "posted" }),
				draft({
					selection: {
						kind: "markdown",
						path: "new.ts",
						startLine: 3,
						endLine: 3,
						quote: "Text",
					},
				}),
			],
		});
		expect(byId.get("new code")?.drafts).toBe(2);
	});
});

test("a score of a deleted line finds its step in a renamed file", () => {
	const steps = [step("gone", lines("old.ts", 3, 3, "old"))];
	const importance: ImportanceFile[] = [
		{
			path: "new.ts",
			spans: [
				{ side: "old", startLine: 3, endLine: 3, score: 5, reason: "Why" },
			],
		},
	];
	const diff = [
		{
			oldPath: "old.ts",
			newPath: "new.ts",
			status: "renamed" as const,
			binary: false,
			insertions: 0,
			deletions: 1,
			hunks: [],
		},
	];
	expect(status(steps, { diff, importance }).get("gone")?.importance).toEqual({
		score: 5,
		reason: "Why",
	});
});

test("a step of a renamed file has its new name, and the comments on its deleted lines", () => {
	const diff = [
		parseFileDiff({
			path: "new.ts",
			oldPath: "old.ts",
			statOnly: false,
			patch:
				"diff --git a/old.ts b/new.ts\nrename from old.ts\nrename to new.ts\n--- a/old.ts\n+++ b/new.ts\n@@ -1,3 +1,2 @@\n a\n-b\n c",
			insertions: 0,
			deletions: 1,
		}),
	];
	const built = buildModel({
		steps: [step("a", lines("old.ts", 2, 2, "old"))],
		links: [],
		flows: [],
		outsideUses: [],
		implementations: [],
		diff,
	});
	expect(built.byId.get("a")?.paths).toEqual(["new.ts"]);
	// GitLab gives the old path. GitHub gives the new one on both sides.
	const discussions = ["old.ts", "new.ts"].map(
		(oldPath): HostDiscussion => ({
			id: oldPath,
			resolved: false,
			notes: [],
			position: { newPath: "new.ts", oldPath, newLine: null, oldLine: 2 },
		}),
	);
	expect(countOutside(discussions, built, diff)).toBe(0);
	const { discussions: count } =
		buildStatus(built, {
			diff,
			viewed: {},
			importance: null,
			drafts: [],
			discussions,
		}).get("a") ?? {};
	expect(count).toBe(2);
});

test("counts the discussions that no step shows, but not those near a step", () => {
	const context = (line: number) => ({
		kind: "context" as const,
		oldLine: line,
		newLine: line < 6 ? line : line + 1,
		text: "",
	});
	const diff: ParsedFileDiff[] = [
		{
			oldPath: "a.ts",
			newPath: "a.ts",
			status: "modified",
			binary: false,
			insertions: 1,
			deletions: 0,
			hunks: [
				{
					header: "@@ -1,10 +1,11 @@",
					oldStart: 1,
					oldLines: 10,
					newStart: 1,
					newLines: 11,
					lines: [
						...[1, 2, 3, 4, 5].map(context),
						{ kind: "add", oldLine: null, newLine: 6, text: "" },
						...[6, 7, 8, 9, 10].map(context),
					],
				},
			],
		},
	];
	const at = (newLine: number): HostDiscussion => ({
		id: `${newLine}`,
		resolved: false,
		notes: [],
		position: { newPath: "a.ts", oldPath: "a.ts", newLine, oldLine: null },
	});
	expect(
		countOutside(
			[at(6), at(3), at(2), at(11), { ...at(1), position: null }],
			model([step("a", lines("a.ts", 6))]),
			diff,
		),
	).toBe(2);
});
