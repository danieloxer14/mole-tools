import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { FakeReviewAgent } from "../../../../../test/fakes/FakeReviewAgent";
import type { AgentTurn, ReviewAgent } from "../../../../ports/review-agent";
import type { Question } from "./ask";
import { createCall } from "./call";

const dirs: string[] = [];
afterEach(async () => {
	for (const dir of dirs.splice(0))
		await rm(dir, { recursive: true, force: true });
});

/** Writes the next answer to the output file, like a real agent. */
function agentWith(...answers: unknown[]) {
	const turns: AgentTurn[] = [];
	const agent: ReviewAgent = {
		preflight: async () => {},
		async *run(turn) {
			turns.push(turn);
			yield { kind: "session", sessionId: "first" };
			const answer = answers[turns.length - 1];
			if (answer !== undefined && turn.writeDir)
				await Bun.write(
					join(turn.writeDir, "output.json"),
					typeof answer === "string" ? answer : JSON.stringify(answer),
				);
			yield { kind: "turn_end" };
		},
	};
	return { agent, turns };
}
const question = (
	change: Partial<Question<number[]>> = {},
): Question<number[]> => ({
	name: "count",
	kind: "steps",
	rules: "RULES",
	input: "INPUT",
	task: "Count.",
	schema: z.array(z.number()),
	findProblems: (numbers) => numbers.filter((n) => n < 0).map((n) => `${n}`),
	...change,
});
async function callWith(
	agent: ReviewAgent,
	{
		answers = new Map<string, unknown>(),
		signal = new AbortController().signal,
	} = {},
) {
	const runDir = await mkdtemp(join(tmpdir(), "flows-call-"));
	dirs.push(runDir);
	const call = createCall({
		agent,
		selection: { agent: "claude", model: null, effort: null },
		worktreePath: runDir,
		runDir,
		promptText: "PROMPT",
		timeoutSeconds: 5,
		signal,
		answers,
	});
	return { call, runDir };
}

test("sends the input in the message, and the rules after the prompt", async () => {
	const { agent, turns } = agentWith([1]);
	const { call } = await callWith(agent);
	expect(await call(question())).toEqual({ ok: true, output: [1] });
	expect(turns).toHaveLength(1);
	expect(turns[0]?.message).toStartWith("INPUT");
	expect(await Bun.file(turns[0]?.systemPromptFile ?? "").text()).toBe(
		"PROMPT\n\nRULES",
	);
});

test("asks once for a correction, in the same session", async () => {
	const { agent, turns } = agentWith([-1], [2]);
	const { call } = await callWith(agent);
	expect(await call(question())).toEqual({ ok: true, output: [2] });
	expect(turns[1]?.sessionId).toBe("first");
	expect(turns[1]?.message).toContain("- -1");
});

test("keeps the first answer when the correction is worse or not JSON", async () => {
	for (const second of [[-1, -2], "not json"]) {
		const { agent } = agentWith([1, -1], second);
		const { call } = await callWith(agent);
		expect(await call(question())).toEqual({ ok: true, output: [1, -1] });
	}
});

test("a failed agent gets no correction, and gives its reason", async () => {
	const agent = new FakeReviewAgent({
		events: [{ kind: "error", message: "Not signed in" }],
	});
	const { call } = await callWith(agent);
	expect(await call(question())).toEqual({ ok: false, error: "Not signed in" });
	expect(agent.turns).toHaveLength(1);
});

test("remembers a good answer, and asks a failed question again", async () => {
	const answers = new Map<string, unknown>();
	const { agent, turns } = agentWith([1], undefined, undefined, [3]);
	const first = await callWith(agent, { answers });
	await first.call(question());
	expect((await first.call(question({ input: "OTHER" }))).ok).toBe(false);
	const second = await callWith(agent, { answers });
	expect(await second.call(question())).toEqual({ ok: true, output: [1] });
	expect(turns).toHaveLength(3);
	expect(await second.call(question({ input: "OTHER" }))).toEqual({
		ok: true,
		output: [3],
	});
});

test("two equal questions with other names get their own answers", async () => {
	const { agent, turns } = agentWith([1], [2]);
	const answers = new Map<string, unknown>();
	const { call } = await callWith(agent, { answers });
	await call(question({ name: "first" }));
	expect(await call(question({ name: "second" }))).toEqual({
		ok: true,
		output: [2],
	});
	expect(turns).toHaveLength(2);
});

test("runs 8 calls at one time, and takes an urgent one first", async () => {
	const started: string[] = [];
	const gates: (() => void)[] = [];
	const agent: ReviewAgent = {
		preflight: async () => {},
		async *run({ writeDir = "" }) {
			started.push(writeDir.split("/").at(-1) ?? "");
			await new Promise<void>((resolve) => gates.push(resolve));
			await Bun.write(join(writeDir, "output.json"), "[1]");
			yield { kind: "turn_end" };
		},
	};
	const { call } = await callWith(agent);
	const ask = (name: string, isUrgent = false) =>
		call(question({ name, input: name, isUrgent }));
	const running = Array.from({ length: 9 }, (_, index) => ask(`n${index}`));
	running.push(ask("urgent", true));
	const until = async (count: number) => {
		while (started.length < count) await Bun.sleep(1);
	};
	await until(8);
	await Bun.sleep(5);
	expect(started).toHaveLength(8);
	gates.shift()?.();
	await until(9);
	expect(started[8]).toBe("urgent");
	while (started.length < 10 || gates.length > 0) {
		gates.shift()?.();
		await Bun.sleep(1);
	}
	expect((await Promise.all(running)).every(({ ok }) => ok)).toBe(true);
});

test("a call that waits writes nothing after Stop", async () => {
	const controller = new AbortController();
	let started = 0;
	const agent: ReviewAgent = {
		preflight: async () => {},
		async *run({ signal }) {
			started++;
			await new Promise((resolve) =>
				signal?.addEventListener("abort", resolve),
			);
		},
	};
	const { call, runDir } = await callWith(agent, { signal: controller.signal });
	const calls = Array.from({ length: 9 }, (_, index) =>
		call(question({ name: `n${index}`, input: `${index}` })),
	);
	while (started < 8) await Bun.sleep(1);
	controller.abort();
	await Promise.all(calls);
	expect((await readdir(runDir)).sort()).not.toContain("n8");
});
