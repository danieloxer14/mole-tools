import { describe, expect, test } from "bun:test";
import { parseFileDiff } from "../../../../shared/diff-parse";
import type { Analysis, BuildProgress, CodeLink } from "../schema";
import {
	BuildError,
	type BuildInput,
	type BuiltContent,
	buildFlows,
	type Call,
} from "./build";
import { expectedCalls, fileBatches } from "./input";
import { MAX_MESSAGE_BYTES } from "./limits";
import { flowLimit } from "./plan";

const added = (path: string, lines: string[]) =>
	parseFileDiff({
		path,
		statOnly: false,
		patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join("\n")}`,
		insertions: lines.length,
		deletions: 0,
	});
const at = (path: string, line: number) => ({ path, line });
const step = (
	title: string,
	path: string,
	startLine: number,
	endLine: number,
) => ({
	title,
	ranges: [{ path, side: "new", startLine, endLine }],
});

/** `remove` waits for `send`, and then changes the list. */
const APP = [
	"export async function remove(item) {",
	"  close();",
	"  await send(item);",
	"  list.delete(item);",
	"}",
];
const API = ["export const send = (item) => {", "  post(item);", "};"];
const DIFF = [
	added("app.ts", APP),
	added("api.ts", API),
	added("app.test.ts", ["it('removes', () => {});"]),
];
/** The batches sort by name: api.ts, app.ts, app.test.ts. All fit in one. */
const STEPS = {
	steps: [
		step("Remove an item", "app.ts", 1, 5),
		step("Send the item", "api.ts", 1, 3),
		step("Check removing", "app.test.ts", 1, 1),
	],
};
const TEXTS = {
	steps: ["app.ts", "api.ts", "app.test.ts"].map((path, index) => ({
		key: `s${index + 1}`,
		line: { path, side: "new", line: 1 },
		title: `Text s${index + 1}`,
	})),
};
const REMOVE = {
	name: "Remove",
	start: at("app.ts", 2),
	places: [at("app.ts", 2), at("api.ts", 2)],
	result: "It is gone",
};
const plan = (...names: string[]) => ({
	flows: names.map((name) => ({ ...REMOVE, name })),
	behaviours: [],
});
const leave = {
	step: "s1",
	note: "Closes the menu",
	at: at("app.ts", 2),
	next: at("app.ts", 3),
};
const send = {
	step: "s2",
	note: "Sends it",
	at: at("api.ts", 2),
	next: at("app.ts", 3),
};
const back = {
	step: "s1",
	note: "Takes it out of the list",
	at: at("app.ts", 4),
	next: null,
};
const TRACE = { stops: [leave, send, back] };
const GOOD: Record<string, unknown> = {
	"steps-1": STEPS,
	"texts-1": TEXTS,
	plan: plan("Remove"),
	"flow-1": TRACE,
	"tests-1": { tests: [{ key: "s3", line: null }] },
	"tests-again-1": { tests: [{ key: "s3", line: null }] },
};

interface Settings {
	analysis?: Analysis;
	diff?: BuildInput["diff"];
	base?: Record<string, string>;
	/** Before the answer to this question. */
	wait?: Record<string, Promise<void>>;
	signal?: AbortSignal;
}

/** Runs a build with fixed answers. A question with no answer fails. */
async function build(
	answers: Record<string, unknown>,
	{
		analysis = { status: "none", reason: "no-typescript" },
		diff = DIFF,
		base = {},
		wait = {},
		signal = new AbortController().signal,
	}: Settings = {},
) {
	const inputs: Record<string, string> = {};
	const problems: Record<string, string[]> = {};
	const states: { content: BuiltContent | null; progress: BuildProgress }[] =
		[];
	const call: Call = async ({ name, input, schema, findProblems }) => {
		inputs[name] = input;
		await wait[name];
		const parsed = schema.safeParse(answers[name]);
		if (!parsed.success) return { ok: false, error: `No answer to ${name}` };
		problems[name] = findProblems(parsed.data);
		return { ok: true, output: parsed.data };
	};
	const content = await buildFlows(
		{
			pullRequest: {
				title: "T",
				description: "Why",
				mergeBaseSha: "m",
				headSha: "h",
			},
			diff,
			isIgnored: () => false,
			readBase: async (path) => base[path] ?? null,
		},
		{
			call,
			analyse: async () => analysis,
			onChange: (content, progress) => states.push({ content, progress }),
			signal,
		},
	);
	return { content, inputs, problems, states };
}
const call = (from: string, to: string): CodeLink => ({
	from,
	to,
	kind: "calls",
	source: "code",
	proof: {
		name: "send",
		from: at("app.ts", 3),
		to: at("api.ts", 1),
		places: 1,
		marks: [],
	},
});
const withCode = (...links: CodeLink[]): Pick<Settings, "analysis"> => ({
	analysis: {
		status: "ready",
		facts: {
			links,
			outsideUses: [],
			implementations: [],
			blocks: [
				{
					path: "app.ts",
					kind: "function",
					startLine: 1,
					endLine: 5,
					runsAgain: false,
				},
			],
		},
	},
});

test("joins all parts, with a line for each arrow", async () => {
	const { content, problems } = await build(GOOD);
	expect(Object.values(problems).flat()).toEqual([]);
	expect(content.flows).toEqual([
		{
			id: "f1",
			name: "Remove",
			stops: [
				{ step: "s1", note: "Closes the menu", way: null },
				{ step: "s2", note: "Sends it", way: at("app.ts", 3) },
				{ step: "s1", note: "Takes it out of the list", way: at("app.ts", 3) },
			],
		},
	]);
	expect(content.steps.map(({ title }) => title)).toEqual([
		"Text s1",
		"Text s2",
		"Text s3",
	]);
	expect(content.notes).toEqual({
		noAnalysis: "no-typescript",
		failedCalls: {},
	});
});

test("shows the steps first, and then each flow with those before it", async () => {
	const { promise, resolve } = Promise.withResolvers<void>();
	const building = build(
		{
			...GOOD,
			plan: plan("Remove", "Again"),
			"flow-2": { stops: [send, back] },
		},
		{ wait: { "flow-1": promise } },
	);
	await Bun.sleep(5);
	resolve();
	const { states } = await building;
	const flows = states.map(({ content }) =>
		content?.flows.map(({ name }) => name).join(" "),
	);
	expect([...new Set(flows)]).toEqual([
		undefined,
		"",
		"Remove",
		"Remove Again",
	]);
	// A flow that shows does not change any more.
	expect(states.at(-1)?.progress).toEqual({
		steps: { done: 1, total: 1 },
		flows: { done: 2, total: 2 },
		tests: { done: 2, total: 2 },
		texts: { done: 1, total: 1 },
	});
});

test("a message about a step does not show the changes of its neighbour as its own", async () => {
	const diff = [
		parseFileDiff({
			path: "app.ts",
			statOnly: false,
			patch: [
				"diff --git a/app.ts b/app.ts",
				"--- a/app.ts",
				"+++ b/app.ts",
				"@@ -1,4 +1,5 @@",
				" first",
				"-old two",
				"+new two",
				"+three",
				"-old four",
				"+new four",
				" last",
			].join("\n"),
			insertions: 3,
			deletions: 2,
		}),
	];
	const { inputs } = await build(
		{
			"steps-1": {
				steps: [
					{
						title: "Ends",
						ranges: [
							{ path: "app.ts", side: "new", startLine: 2, endLine: 2 },
							{ path: "app.ts", side: "new", startLine: 4, endLine: 4 },
							{ path: "app.ts", side: "old", startLine: 3, endLine: 3 },
						],
					},
					{
						title: "Middle",
						ranges: [
							{ path: "app.ts", side: "new", startLine: 3, endLine: 3 },
							{ path: "app.ts", side: "old", startLine: 2, endLine: 2 },
						],
					},
				],
			},
		},
		{ diff },
	);
	const [, ends, middle] = (inputs["texts-1"] ?? "").split(/^# s\d /m);
	expect(ends?.split("\n").slice(-8).join("\n").trim()).toContain(
		"+ 2 new two\n  3 three\n- 3 old four\n+ 4 new four",
	);
	expect(ends).not.toContain("old two");
	expect(middle).toContain("- 2 old two");
	expect(middle).toContain("+ 3 three");
	expect(middle).not.toMatch(/[+-] \d (new|old four)/);
});

test("only a large PR can have 12 flows", () => {
	const product = (count: number) =>
		added(
			"app.ts",
			Array.from({ length: count }, (_, index) => `${index}`),
		);
	expect(flowLimit([product(499)])).toBe(8);
	expect(flowLimit([product(500)])).toBe(12);
	// Tests, and a file that no agent reads, do not make it large.
	const other = { ...product(600), newPath: "app.test.ts" };
	expect(flowLimit([product(499), other])).toBe(8);
	expect(flowLimit([product(1001)])).toBe(8);
});

test("cuts a very long line in every message, and says so", async () => {
	const long = [...APP.slice(0, 4), `}// ${"x".repeat(5000)}`];
	const { inputs } = await build(GOOD, {
		diff: [added("app.ts", long), ...DIFF.slice(1)],
	});
	for (const name of ["plan", "steps-1", "texts-1", "flow-1"]) {
		expect(inputs[name]).toContain(`${"x".repeat(1900)}`);
		expect(inputs[name]).not.toContain("x".repeat(2001));
		expect(inputs[name]).toContain("x [THE APP CUT THIS LINE]");
	}
});

test("says which lines have no step", async () => {
	const { problems, content } = await build({
		...GOOD,
		"steps-1": { steps: STEPS.steps.slice(1) },
	});
	expect(problems["steps-1"]).toEqual(["No step has app.ts, new lines 1-5."]);
	expect(content.steps.at(-1)).toMatchObject({
		source: "rest",
		title: "Other changes",
	});
});

test("a deleted line of a renamed file goes to its step, by the path in the message", async () => {
	const diff = [
		parseFileDiff({
			path: "new.ts",
			oldPath: "old.ts",
			statOnly: false,
			patch:
				"diff --git a/old.ts b/new.ts\nrename from old.ts\nrename to new.ts\n--- a/old.ts\n+++ b/new.ts\n@@ -1,7 +1,2 @@\n a\n-b\n-c\n-d\n-e\n-f\n g",
			insertions: 0,
			deletions: 5,
		}),
	];
	const range = {
		path: "new.ts",
		side: "old" as const,
		startLine: 2,
		endLine: 6,
	};
	const { content, problems } = await build(
		{ "steps-1": { steps: [{ title: "Take it out", ranges: [range] }] } },
		{ diff },
	);
	expect(problems["steps-1"]).toEqual([]);
	expect(content.steps.map(({ title, ranges }) => [title, ranges])).toEqual([
		["Take it out", [{ ...range, path: "old.ts" }]],
	]);
});

test("a missing link leads only through steps that can be a stop", async () => {
	const chainWith = async (step: string) => {
		const { content } = await build({
			...GOOD,
			"flow-1": { stops: [{ ...leave, next: null }, send, back] },
			"gap-1-1": {
				chain: [
					{ step: "s1", line: at("app.ts", 3) },
					{ step, line: at("api.ts", 2) },
				],
			},
		});
		return [content.flows, content.leftOutFlows];
	};
	// A step that is not there, and a test. So the link is still missing.
	for (const step of ["s99", "s3"])
		expect(await chainWith(step)).toEqual([
			[],
			[{ name: "Remove", reason: "gaps" }],
		]);
});

test("a line of another step is not near", async () => {
	const { problems } = await build({
		...GOOD,
		"steps-1": {
			steps: [
				step("Close", "app.ts", 1, 2),
				step("Send", "api.ts", 1, 3),
				step("Delete", "app.ts", 3, 5),
			],
		},
		"flow-1": { stops: [{ ...leave, at: at("app.ts", 4) }, send] },
	});
	expect(problems["flow-1"]?.[0]).toContain('"at" app.ts:4 is not a line of');
});

test("finds a stop that says what happens only after the call that it leaves with", async () => {
	const { problems } = await build(
		{
			...GOOD,
			"flow-1": {
				stops: [
					{ ...back, next: at("app.ts", 3) },
					{ ...send, next: null },
				],
			},
		},
		withCode(),
	);
	expect(problems["flow-1"]?.[0]).toContain(
		"says what happens at line 4, but the flow leaves this step at line 3",
	);
});

test("joins two stops of one step, and leaves it where the second one does", async () => {
	const { content } = await build({
		...GOOD,
		"flow-1": {
			stops: [{ ...leave, next: at("other.ts", 9) }, leave, send, back],
		},
	});
	expect(content.flows[0]?.stops.map(({ step }) => step)).toEqual([
		"s1",
		"s2",
		"s1",
	]);
	expect(content.flows[0]?.stops[1]?.way).toEqual(at("app.ts", 3));
});

test("asks about a missing link alone, and uses only an answer with a line of the two steps", async () => {
	const gap = async (chain: unknown[], analysis = {}) => {
		const { content, inputs } = await build(
			{
				...GOOD,
				"flow-1": { stops: [{ ...leave, next: null }, send, back] },
				"gap-1-1": { chain },
			},
			analysis,
		);
		return {
			way: content.flows[0]?.stops[1]?.way,
			wasAsked: "gap-1-1" in inputs,
		};
	};
	const line = at("app.ts", 3);
	expect(await gap([{ step: "s1", line }])).toEqual({
		way: line,
		wasAsked: true,
	});
	expect((await gap([])).way).toBeUndefined();
	expect(
		(await gap([{ step: "s1", line: at("other.ts", 3) }])).way,
	).toBeUndefined();
	// The code shows this one, so nobody has to look for it.
	expect(await gap([], withCode(call("s1", "s2")))).toEqual({
		way: null,
		wasAsked: false,
	});
});

test("names each planned flow that it does not show", async () => {
	const { content } = await build({
		...GOOD,
		plan: plan("Remove", "Same", "Small", "Lost", "Gap"),
		"flow-2": TRACE,
		"flow-3": { stops: [{ ...leave, next: null }] },
		"flow-5": {
			stops: [
				{ ...leave, next: null },
				{ ...send, next: null },
			],
		},
	});
	expect(content.flows.map(({ name }) => name)).toEqual(["Remove"]);
	expect(content.leftOutFlows).toEqual([
		{ name: "Same", reason: "same" },
		{ name: "Small", reason: "one-step" },
		{ name: "Lost", reason: "failed" },
		{ name: "Gap", reason: "gaps" },
	]);
});

test("a flow name is never cut, and the agent must write a complete one", async () => {
	const long = "Print a report that has very wide columns";
	const { content, problems } = await build({
		...GOOD,
		plan: plan(long, "Print a report that has…"),
		"flow-2": { stops: [send, back] },
	});
	expect(problems.plan).toEqual([
		expect.stringContaining("has 41 characters. The most is 40."),
		expect.stringContaining('"Print a report that has…" is cut.'),
	]);
	expect(content.flows[0]?.name).toBe(long);
});

test("texts with a line of another step are not used", async () => {
	const [first, second, third] = TEXTS.steps;
	const { content, problems } = await build({
		...GOOD,
		"texts-1": {
			steps: [
				{ ...first, line: second?.line },
				{ ...second, line: null },
				third,
			],
		},
	});
	expect(problems["texts-1"]).toEqual([
		expect.stringContaining("It is a line of s2. Are these the texts of s2?"),
		expect.stringContaining('s2 has no "line".'),
	]);
	expect(content.steps.map(({ title }) => title)).toEqual([
		"Remove an item",
		"Send the item",
		"Text s3",
	]);
});

describe("what no flow shows", () => {
	const behaviours = (...flows: (string | null)[]) =>
		flows.map((flow, index) => ({ what: `Behaviour ${index + 1}`, flow }));
	const at3 = { number: 1, flow: 1, stop: 3, line: at("app.ts", 4) };
	const nowhere = (number: number) => ({
		number,
		flow: null,
		stop: null,
		line: null,
	});
	const more = (name: string, ...numbers: number[]) => ({
		...REMOVE,
		name,
		behaviours: numbers,
	});

	test("gets its own flow, behind the others", async () => {
		const { content, inputs, problems } = await build({
			...GOOD,
			plan: {
				...plan("Remove"),
				behaviours: behaviours("Remove", "Remove", null),
			},
			check: {
				behaviours: [at3, nowhere(2), nowhere(3)],
				flows: [more("Remove from the page", 2)],
			},
			"flow-2": { stops: [send, back] },
		});
		expect(problems.check).toEqual([]);
		expect(inputs.check).toContain('2. Behaviour 2 (planned in "Remove")');
		expect(inputs.check).toContain('3. "Takes it out of the list"');
		expect(content.flows.map(({ id, name }) => [id, name])).toEqual([
			["f1", "Remove"],
			["f2", "Remove from the page"],
		]);
		expect(content.leftOutFlows).toEqual([
			{ name: "Behaviour 3", reason: "one-step" },
		]);
	});

	test("a claim with no line of its stop does not count", async () => {
		const { content, problems } = await build({
			...GOOD,
			plan: { ...plan("Remove"), behaviours: behaviours("Remove", "Remove") },
			check: {
				behaviours: [
					{ ...at3, line: at("api.ts", 2) },
					{ ...at3, number: 2, stop: 9 },
				],
				flows: [],
			},
		});
		expect(problems.check).toEqual([
			expect.stringContaining("api.ts:2 is not a line of the step at stop 3"),
			"Behaviour 2: there is no stop 9 in flow 1.",
		]);
		expect(content.leftOutFlows).toEqual([
			{ name: "Behaviour 1", reason: "not-found" },
			{ name: "Behaviour 2", reason: "not-found" },
		]);
	});

	test("is named when there is no room for its flow", async () => {
		const names = Array.from({ length: 7 }, (_, index) => `Flow ${index + 1}`);
		// Each flow needs its own stops.
		const stops = [
			[leave, send],
			[send, leave],
			[leave, send, leave],
			[send, leave, send],
			[leave, send, leave, send],
			[send, leave, send, leave],
			[leave, send, leave, send, leave],
		];
		const { content, states } = await build({
			...GOOD,
			plan: { ...plan(...names), behaviours: behaviours("Flow 1", null, null) },
			...Object.fromEntries(
				stops.map((each, index) => [`flow-${index + 1}`, { stops: each }]),
			),
			check: {
				behaviours: [
					{ ...at3, stop: 1, line: at("app.ts", 2) },
					nowhere(2),
					nowhere(3),
				],
				// The third one has its flow already.
				flows: [more("The last one", 3), more("No room", 2, 3)],
			},
			"flow-8": { stops: [send, leave, send, leave, send] },
		});
		expect(content.flows).toHaveLength(8);
		expect(content.flows.at(-1)?.name).toBe("The last one");
		expect(content.leftOutFlows).toEqual([
			{ name: "Behaviour 2", reason: "limit" },
		]);
		// Seven flows, the check, and one more flow.
		expect(states.at(-1)?.progress.flows).toEqual({ done: 9, total: 9 });
	});

	test("a line that the PR did not change is no proof", async () => {
		const unchanged = [
			{ step: "s1", line: 3 },
			{ step: "s2", line: 8 },
		];
		const diff = [
			parseFileDiff({
				path: "app.ts",
				statOnly: false,
				patch: [
					"diff --git a/app.ts b/app.ts",
					"--- a/app.ts",
					"+++ b/app.ts",
					"@@ -1,7 +1,9 @@",
					...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((line) =>
						line === 2 || line === 7 ? `+new ${line}` : ` old ${line}`,
					),
				].join("\n"),
				insertions: 2,
				deletions: 0,
			}),
		];
		const { content, problems } = await build(
			{
				"steps-1": {
					steps: [
						step("First", "app.ts", 2, 2),
						step("Second", "app.ts", 7, 7),
					],
				},
				plan: { ...plan("Remove"), behaviours: behaviours("Remove", "Remove") },
				"flow-1": {
					stops: [
						{
							step: "s1",
							note: "a",
							at: at("app.ts", 2),
							next: at("app.ts", 2),
						},
						{ step: "s2", note: "b", at: at("app.ts", 7), next: null },
					],
				},
				check: {
					behaviours: unchanged.map(({ line }, index) => ({
						number: index + 1,
						flow: 1,
						stop: index + 1,
						line: at("app.ts", line),
					})),
					flows: [],
				},
			},
			{ diff },
		);
		expect(problems.check).toHaveLength(2);
		expect(content.leftOutFlows.map(({ reason }) => reason)).toEqual([
			"not-found",
			"not-found",
		]);
	});

	test("a new flow needs a name of its own", async () => {
		const { problems } = await build({
			...GOOD,
			plan: { ...plan("Remove"), behaviours: behaviours("Remove", null) },
			check: {
				behaviours: [at3, nowhere(2)],
				flows: [more("Remove", 2)],
			},
			"flow-2": { stops: [send, back] },
		});
		expect(problems.check).toEqual([
			'There is already a flow "Remove". Write another name.',
		]);
	});

	test("nothing is lost when the check gets no answer", async () => {
		const { content } = await build({
			...GOOD,
			plan: { ...plan("Remove"), behaviours: behaviours("Remove", null) },
		});
		expect(content.flows).toHaveLength(1);
		expect(content.leftOutFlows).toEqual([
			{ name: "Behaviour 2", reason: "failed" },
		]);
		expect(content.notes.failedCalls).toEqual({ check: 1 });
	});

	test("a flow that is left out already is not looked for again", async () => {
		const { content, inputs } = await build({
			...GOOD,
			plan: { ...plan("Small"), behaviours: behaviours("Small") },
			"flow-1": { stops: [{ ...leave, next: null }] },
		});
		expect("check" in inputs).toBe(false);
		expect(content.leftOutFlows).toEqual([
			{ name: "Small", reason: "one-step" },
		]);
	});
});

test("takes out a Before about something that the old code did not know", async () => {
	const beforeOf = async (before: string) => {
		const { content } = await build(
			{
				...GOOD,
				"texts-1": {
					steps: TEXTS.steps.map((each) => ({
						...each,
						beforeAfter: [{ before, after: "It now closes." }],
					})),
				},
			},
			{
				base: { "app.ts": "function remove() { warn(); }" },
				diff: [
					added("app.ts", [
						...APP.slice(0, 1),
						"  hideToast();",
						...APP.slice(2),
					]),
					...DIFF.slice(1),
				].map((file) => ({ ...file, oldPath: file.newPath })),
			},
		);
		return content.steps[0]?.texts?.beforeAfter?.[0]?.before;
	};
	expect(await beforeOf("Before, the toast stayed open.")).toBeUndefined();
	const right = "Before, remove only gave a warning.";
	expect(await beforeOf(right)).toBe(right);
});

test("a part that fails does not lose the other parts", async () => {
	const large = Array.from({ length: 400 }, (_, index) => `line ${index}`);
	const { content } = await build(
		{ "steps-1": STEPS, "texts-1": { steps: [] } },
		{ diff: [...DIFF, added("large.ts", large)] },
	);
	expect(content.steps.map(({ source, title }) => [source, title])).toEqual([
		["agent", "Remove an item"],
		["agent", "Send the item"],
		["agent", "Check removing"],
		["app", "Changes in large.ts"],
	]);
	expect(content.notes.failedCalls).toEqual({
		steps: 1,
		plan: 1,
		tests: 2,
	});
});

test("a build with no steps fails with the reason of the agent", async () => {
	const failed = await build({ plan: plan("Remove") }).catch(
		(error: unknown) => error,
	);
	expect(failed).toBeInstanceOf(BuildError);
	expect((failed as BuildError).failure).toEqual({
		kind: "agent",
		detail: "No answer to steps-1",
	});
});

test("asks nothing more after a stop", async () => {
	const controller = new AbortController();
	const { promise, resolve } = Promise.withResolvers<void>();
	const asked: string[] = [];
	const building = buildFlows(
		{
			pullRequest: {
				title: "T",
				description: "",
				mergeBaseSha: "m",
				headSha: "h",
			},
			diff: DIFF,
			isIgnored: () => false,
			readBase: async () => null,
		},
		{
			call: async ({ name, schema }) => {
				asked.push(name);
				await promise;
				const parsed = schema.safeParse(GOOD[name]);
				return parsed.success
					? { ok: true, output: parsed.data }
					: { ok: false, error: "" };
			},
			analyse: async () => ({ status: "none", reason: "failed" }),
			onChange: () => {},
			signal: controller.signal,
		},
	);
	controller.abort();
	resolve();
	await expect(building).rejects.toThrow();
	expect(asked.sort()).toEqual(["plan", "steps-1"]);
});

test("puts a test and the styles in the batch of their code", () => {
	const names = [
		"src/a/__tests__/menu.test.tsx",
		"src/b/other.ts",
		"src/a/menu.tsx",
		"src/a/menu.module.css",
	];
	const paths = fileBatches(names.map((name) => added(name, ["x"])))
		.flat()
		.map(({ newPath }) => newPath);
	expect(paths.at(-1)).toBe("src/b/other.ts");
});

describe("the code that a test checks", () => {
	const on = (line: number, or?: number) => ({
		tests: [
			{
				key: "s3",
				line: at("app.ts", line),
				...(or === undefined ? {} : { or: at("api.ts", or) }),
			},
		],
	});
	const linksFor = async (first: unknown, second: unknown) =>
		(await build({ ...GOOD, "tests-1": first, "tests-again-1": second }))
			.content.links;
	const link = { from: "s3", to: "s1", kind: "tests", source: "ai" } as const;

	test("two answers must name the same step, and the line is kept when it is the same", async () => {
		expect(await linksFor(on(4), on(4))).toEqual([
			{ ...link, line: at("app.ts", 4) },
		]);
		expect(await linksFor(on(4), on(2))).toEqual([{ ...link, line: null }]);
		const api = { tests: [{ key: "s3", line: at("api.ts", 2) }] };
		expect(await linksFor(on(4), api)).toEqual([]);
		// Two places that are as likely are a guess, and a failed call is no answer.
		expect(await linksFor(on(4), on(4, 2))).toEqual([]);
		expect(await linksFor(on(4), undefined)).toEqual([]);
	});

	test("nobody asks about a test that calls the changed code, or a line that is not changed", async () => {
		const known: CodeLink = { ...call("s3", "s1"), kind: "tests" };
		const { inputs } = await build(GOOD, withCode(known));
		expect("tests-1" in inputs).toBe(false);
		const { problems } = await build({ ...GOOD, "tests-1": on(99) });
		expect(problems["tests-1"]?.[0]).toContain("app.ts:99 is not");
	});

	test("a link that comes last changes no flow and no step", async () => {
		const { promise, resolve } = Promise.withResolvers<void>();
		const building = build(
			{ ...GOOD, "tests-1": on(4), "tests-again-1": on(4) },
			{ wait: { "tests-1": promise } },
		);
		await Bun.sleep(5);
		resolve();
		const { states } = await building;
		const [before, after] = states.slice(-2).map(({ content }) => content);
		expect(before?.links).toEqual([]);
		expect(after?.links).toHaveLength(1);
		expect({ ...after, links: [] }).toEqual({ ...before, links: [] });
	});
});

describe("limits of the input", () => {
	const lines = (count: number, width = 10) =>
		Array.from({ length: count }, (_, index) => `${index} `.padEnd(width, "x"));
	/** Answers every question about steps with one step for each file. */
	const answerAll = async (diff: BuildInput["diff"]) => {
		const inputs = new Map<string, string>();
		const call: Call = async ({ name, kind, input, schema }) => {
			inputs.set(name, input);
			if (kind !== "steps") return { ok: false, error: "no answer" };
			const steps = [...input.matchAll(/^## (\S+) \((\w+)\)$/gm)].map(
				([, path = ""]) => step(`Change ${path}`, path, 1, 1000),
			);
			const answer = schema.safeParse({ steps });
			if (!answer.success) throw new Error("Expected steps");
			return { ok: true, output: answer.data };
		};
		const content = await buildFlows(
			{
				pullRequest: {
					title: "Large",
					description: "",
					headSha: "h",
					mergeBaseSha: "b",
				},
				diff,
				isIgnored: () => false,
				readBase: async () => null,
			},
			{
				call,
				analyse: async () => ({ status: "none", reason: "no-typescript" }),
				onChange: () => {},
				signal: new AbortController().signal,
			},
		);
		// The task comes after the input.
		for (const [name, input] of inputs)
			expect([
				name,
				Buffer.byteLength(input) + 2000 <= MAX_MESSAGE_BYTES,
			]).toEqual([name, true]);
		return { content, inputs };
	};
	const linesOfSteps = ({ steps }: BuiltContent) =>
		steps
			.flatMap(({ ranges }) => ranges)
			.reduce(
				(sum, { startLine, endLine }) => sum + endLine - startLine + 1,
				0,
			);

	test("a large file gets one step without AI, and no agent reads its code", async () => {
		const diff = [
			added("app.ts", APP),
			added("data.ts", lines(1001)),
			added("wide.ts", lines(150, 1900)),
			added("fits.ts", lines(1000)),
		];
		const { content, inputs } = await answerAll(diff);
		expect(content.steps.map(({ source, title }) => [source, title])).toEqual([
			["agent", "Change app.ts"],
			["agent", "Change fits.ts"],
			["app", "Changes in data.ts"],
			["app", "Changes in wide.ts"],
		]);
		const plan = inputs.get("plan") ?? "";
		expect(plan).toContain(
			"## data.ts (modified)\nThe app does not show these 1001 changed lines",
		);
		expect(plan).toContain("+ 999 998 ");
		expect(plan).not.toContain("+ 1001 ");
		expect(expectedCalls(diff.slice(1, 2))).toBeGreaterThan(0);
	});

	test("more than 40 calls for steps: product code goes first, and no line is lost", async () => {
		const diff = Array.from({ length: 45 }, (_, index) => {
			const isTest = index < 10;
			return added(
				`${String(index).padStart(2, "0")}.${isTest ? "test." : ""}ts`,
				lines(290),
			);
		});
		const { content, inputs } = await answerAll(diff);
		expect(
			[...inputs.keys()].filter((name) => name.startsWith("steps-")),
		).toHaveLength(40);
		const plain = content.steps.filter(({ source }) => source === "app");
		expect(plain.map(({ title }) => title)).toEqual(
			["05", "06", "07", "08", "09"].map(
				(name) => `Changes in ${name}.test.ts`,
			),
		);
		expect(linesOfSteps(content)).toBe(45 * 290);
	});

	test("a message over the limit first loses unchanged lines, and then the largest files", async () => {
		/** One changed line between many unchanged ones. */
		const withContext = (path: string, changed: number, unchanged: number) => {
			const all = [
				...lines(unchanged, 500).map((line) => ` ${line}`),
				...lines(changed, 500).map((line) => `+${line}`),
			];
			return parseFileDiff({
				path,
				statOnly: false,
				patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,${unchanged} +1,${unchanged + changed} @@\n${all.join("\n")}`,
				insertions: changed,
				deletions: 0,
			});
		};
		const some = [0, 1, 2].map((index) => withContext(`${index}.ts`, 2, 350));
		const less = (await answerAll(some)).inputs.get("plan") ?? "";
		expect(less).toContain("+ 352 ");
		expect(less).not.toMatch(/^ {2}1 /m);
		const many = [380, 370, 360, 50].map((count, index) =>
			withContext(`${index}.ts`, count, 1),
		);
		const named = (await answerAll(many)).inputs.get("plan") ?? "";
		expect(named).toContain(
			"## 0.ts (modified)\nThe app does not show these 380",
		);
		expect(named).toContain("## 3.ts (modified)\n@@");
	});

	test("thousands of steps do not make a message too large", async () => {
		const diff = Array.from({ length: 300 }, (_, index) =>
			added(`${"long-folder-name/".repeat(20)}${index}.ts`, lines(60, 300)),
		);
		const { content } = await answerAll(diff);
		expect(linesOfSteps(content)).toBe(300 * 60);
	});
});

test("each kind of call can fail, and the rest of the result is complete", async () => {
	const answers: Record<string, unknown> = {
		...GOOD,
		plan: {
			...plan("Remove"),
			behaviours: [{ what: "The item goes away", flow: "Remove" }],
		},
		// Nothing leads to the last stop.
		"flow-1": { stops: [leave, send, back, { ...send, next: null }] },
		"gap-1-3": { chain: [] },
		check: {
			behaviours: [{ number: 1, flow: 1, stop: 3, line: at("app.ts", 4) }],
			flows: [],
		},
	};
	const diff = [...DIFF, added("z.ts", lines300())];
	answers["steps-2"] = { steps: [step("Add z", "z.ts", 1, 300)] };
	const kinds = {
		"steps-2": "steps",
		plan: "plan",
		"flow-1": "flow",
		"gap-1-3": "gap",
		check: "check",
		"tests-1": "tests",
		"texts-1": "texts",
	};
	for (const [name, kind] of Object.entries(kinds)) {
		const { [name]: _, ...rest } = answers;
		const { content, inputs } = await build(rest, { diff });
		expect(name in inputs).toBe(true);
		expect([name, content.notes.failedCalls[kind as "steps"]]).toEqual([
			name,
			1,
		]);
		// Every changed line is in a step.
		const count = content.steps
			.flatMap(({ ranges }) => ranges)
			.reduce(
				(sum, { startLine, endLine }) => sum + endLine - startLine + 1,
				0,
			);
		expect(count).toBe(309);
		const hasFlow = !["plan", "flow-1"].includes(name);
		expect([name, content.flows.length]).toEqual([name, hasFlow ? 1 : 0]);
	}
});
const lines300 = () => Array.from({ length: 300 }, (_, index) => `z${index}`);
