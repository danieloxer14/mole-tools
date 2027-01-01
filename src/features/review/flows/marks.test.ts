import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitAdapter } from "../../../adapters/vcs/git";
import { parseFileDiffs } from "../../../shared/diff-parse";
import { toSteps } from "./coverage";
import type { FlowStep } from "./schema";
import { changedLines } from "./step-lines";
import { keptMarks } from "./viewed";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

type Files = Record<string, string | null>;
const numbered = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, index) => `line ${from + index}`);
const text = (...lines: string[]) => `${lines.join("\n")}\n`;

/** A real repo, with the base and the PR of two revisions. */
async function repo() {
	const dir = await mkdtemp(join(tmpdir(), "flows-marks-"));
	cleanups.push(() => rm(dir, { recursive: true, force: true }));
	const git = (...args: string[]) =>
		Bun.$`git -C ${dir} -c user.name=t -c user.email=t@t.t ${args}`
			.quiet()
			.text();
	await git("init", "-q", "-b", "main");
	const commit = async (files: Files, parent?: string) => {
		if (parent) await git("checkout", "-q", "--detach", parent);
		for (const [path, content] of Object.entries(files))
			if (content === null) await rm(join(dir, path));
			else await Bun.write(join(dir, path), content);
		await git("add", "-A");
		await git("commit", "-q", "--allow-empty", "-m", "x");
		return (await git("rev-parse", "HEAD")).trim();
	};
	const vcs = new GitAdapter();
	const diff = async (from: string, to: string) =>
		parseFileDiffs(await vcs.diffRange(dir, from, to));
	/**
	 * The names of the new steps that keep a mark. A step is a list of changed lines, such as
	 * "a.ts:3" or "-a.ts:3". "rest" has all lines that no step has.
	 */
	const kept = async (
		before: {
			base: string;
			head: string;
			viewed: Record<string, string[]>;
			/** Steps with no mark. */
			left?: Record<string, string[]>;
		},
		after: { base: string; head: string; steps: Record<string, string[]> },
	) => {
		const stepsOf = (
			changes: Awaited<ReturnType<typeof diff>>,
			wanted: Record<string, string[]>,
		) =>
			toSteps(
				Object.entries(wanted).map(([title, places]) => ({
					source: "agent" as const,
					title,
					ranges: places.map((place) => {
						const [, minus, path = "", line] =
							/^(-?)(.*):(\d+)$/.exec(place) ?? [];
						return {
							path,
							side: minus ? ("old" as const) : ("new" as const),
							startLine: Number(line),
							endLine: Number(line),
						};
					}),
				})),
				changes,
				(path) => path.endsWith(".lock"),
			);
		const oldDiff = await diff(before.base, before.head);
		const newDiff = await diff(after.base, after.head);
		const oldSteps: FlowStep[] = stepsOf(oldDiff, {
			...before.viewed,
			...before.left,
		});
		const newSteps: FlowStep[] = stepsOf(newDiff, after.steps);
		// The given lines are real changes, so no step is empty.
		for (const [steps, changes] of [
			[oldSteps, oldDiff],
			[newSteps, newDiff],
		] as const)
			expect(steps.flatMap(({ ranges }) => ranges).length > 0).toBe(
				changedLines(changes).size > 0,
			);
		const marks = keptMarks(
			{
				diff: oldDiff,
				file: {
					version: 1,
					lostMarks: false,
					buildId: "old",
					builtAt: "",
					revision: { headSha: before.head, mergeBaseSha: before.base },
					prompt: { preset: "default", version: 1 },
					agent: { agent: "claude", model: null, effort: null },
					steps: oldSteps,
					links: [],
					outsideUses: [],
					implementations: [],
					flows: [],
					leftOutFlows: [],
					viewed: Object.fromEntries(
						oldSteps
							.filter(({ title }) => title in before.viewed)
							.map(({ id, title }) => [id, `at ${title}`]),
					),
					notes: { noAnalysis: null, failedCalls: {} },
				},
			},
			newSteps,
			newDiff,
			{
				head: await diff(before.head, after.head),
				base: await diff(before.base, after.base),
			},
		);
		return newSteps
			.filter(({ id }) => marks[id] !== undefined)
			.map(({ title }) => title);
	};
	return { commit, kept };
}

const A = numbered(1, 30);
/** The PR changes line 10 and adds a line at the end. */
const withChange = (lines: string[], change = "changed") =>
	text(...lines.map((line) => (line === "line 10" ? change : line)), "end");

test("a rebase with the same code keeps all marks", async () => {
	const { commit, kept } = await repo();
	const base = await commit({ "a.ts": text(...A) });
	const head = await commit({ "a.ts": withChange(A) });
	const more = ["new 1", "new 2", ...A];
	const newBase = await commit(
		{ "a.ts": text(...more), "other.ts": text("x") },
		base,
	);
	const newHead = await commit({ "a.ts": withChange(more) });
	expect(
		await kept(
			{
				base,
				head,
				viewed: { change: ["a.ts:10", "-a.ts:10"], end: ["a.ts:31"] },
			},
			{
				base: newBase,
				head: newHead,
				steps: { change: ["a.ts:12", "-a.ts:12"], end: ["a.ts:33"] },
			},
		),
	).toEqual(["change", "end"]);
});

test("only the step with the changed line loses its mark", async () => {
	const { commit, kept } = await repo();
	const base = await commit({ "a.ts": text(...A) });
	const head = await commit({ "a.ts": withChange(A) });
	const newHead = await commit({ "a.ts": withChange(A, "changed again") });
	expect(
		await kept(
			{
				base,
				head,
				viewed: { change: ["a.ts:10", "-a.ts:10"], end: ["a.ts:31"] },
			},
			{
				base,
				head: newHead,
				steps: { change: ["a.ts:10", "-a.ts:10"], end: ["a.ts:31"] },
			},
		),
	).toEqual(["end"]);
});

test("a renamed file keeps its marks, also on deleted lines", async () => {
	const { commit, kept } = await repo();
	const base = await commit({ "a.ts": text(...A) });
	const head = await commit({ "a.ts": withChange(A) });
	const newHead = await commit({ "a.ts": null, "b.ts": withChange(A) });
	expect(
		await kept(
			{ base, head, viewed: { change: ["a.ts:10", "-a.ts:10"] } },
			{ base, head: newHead, steps: { change: ["b.ts:10", "-a.ts:10"] } },
		),
	).toEqual(["change"]);
});

test("steps can be split and joined, and a new step needs all its lines", async () => {
	const { commit, kept } = await repo();
	const base = await commit({ "a.ts": text("a") });
	const head = await commit({ "a.ts": text("a", "b", "c", "d", "e") });
	const same = { base, head };
	expect(
		await kept(
			{
				...same,
				viewed: { one: ["a.ts:2", "a.ts:3"], two: ["a.ts:4"] },
			},
			{ ...same, steps: { split: ["a.ts:2"], joined: ["a.ts:3", "a.ts:4"] } },
		),
	).toEqual(["split", "joined"]);
	expect(
		await kept(
			{
				...same,
				viewed: { one: ["a.ts:2"] },
				left: { two: ["a.ts:3", "a.ts:4", "a.ts:5"] },
			},
			{ ...same, steps: { more: ["a.ts:2", "a.ts:3"], rest: ["a.ts:5"] } },
		),
	).toEqual([]);
});

test("a line that the base got in the meantime is not new, and the next lines still match", async () => {
	const { commit, kept } = await repo();
	const base = await commit({ "a.ts": text(...A) });
	const head = await commit({ "a.ts": text("top", ...A, "end") });
	// The first line of the PR is in the new base now.
	const newBase = await commit({ "a.ts": text("top", ...A) }, base);
	const newHead = await commit({ "a.ts": text("top", ...A, "end") });
	expect(
		await kept(
			{ base, head, viewed: { end: ["a.ts:32"] } },
			{ base: newBase, head: newHead, steps: { end: ["a.ts:32"] } },
		),
	).toEqual(["end"]);
});

test("a binary file keeps its mark only while it is the same", async () => {
	const { commit, kept } = await repo();
	const image = (end: string) => `\0\u0001${end}`;
	const base = await commit({ "a.ts": text("a") });
	const head = await commit({ "x.png": image("1"), "y.png": image("1") });
	const newHead = await commit({ "a.ts": text("a", "b") });
	const old = { base, head, viewed: { "Other changes": [] } };
	// The new line is another step, so "Other changes" has the same files as before.
	expect(
		await kept(old, { base, head: newHead, steps: { line: ["a.ts:2"] } }),
	).toEqual(["Other changes"]);
	const changed = await commit({ "x.png": image("2") });
	expect(
		await kept(old, { base, head: changed, steps: { line: ["a.ts:2"] } }),
	).toEqual([]);
});

const OTHER = { "Other changes": [] };

test("an ignored file that the PR deletes now has lost its mark", async () => {
	const { commit, kept } = await repo();
	const base = await commit({ "a.ts": text("a"), "gen.lock": text("1") });
	const head = await commit({ "a.ts": text("a", "b"), "gen.lock": text("2") });
	const newHead = await commit({ "gen.lock": null });
	expect(
		await kept(
			{ base, head, viewed: OTHER, left: { line: ["a.ts:2"] } },
			{ base, head: newHead, steps: { line: ["a.ts:2"] } },
		),
	).toEqual([]);
});

test("a new ignored file keeps its mark when the base loses another file", async () => {
	const { commit, kept } = await repo();
	const base = await commit({ "a.ts": text("a"), "old.ts": text("x") });
	const change = { "a.ts": text("a", "b"), "gen.lock": text("1") };
	const head = await commit(change);
	const newBase = await commit({ "old.ts": null }, base);
	const newHead = await commit(change);
	expect(
		await kept(
			{ base, head, viewed: OTHER, left: { line: ["a.ts:2"] } },
			{ base: newBase, head: newHead, steps: { line: ["a.ts:2"] } },
		),
	).toEqual(["Other changes"]);
});
