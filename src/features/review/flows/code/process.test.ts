import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyseCode, CODE_COMMAND } from "./process";
import type { AnalysedStep } from "./step-links";

const LIMITS = { timeMs: 30_000, memoryKb: 4 * 1024 * 1024 };
const MANY = 8_000;
const FILES = {
	"many.ts": "function one() {\n\treturn 1;\n}\n".repeat(MANY),
	"bell.ts": "export function ring() {\n\treturn 1;\n}\n",
	"door.ts":
		'import { ring } from "./bell";\nexport const open = () => ring();\n',
};
let worktreePath: string;
let headSha: string;

beforeAll(async () => {
	worktreePath = await mkdtemp(join(tmpdir(), "flows-process-"));
	for (const [path, text] of Object.entries(FILES))
		await Bun.write(join(worktreePath, path), text);
	await git("init", "--quiet");
	await git("add", ".");
	await git(
		...["-c", "user.name=Test", "-c", "user.email=test@example.com"],
		...["-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Start"],
	);
	headSha = (await git("rev-parse", "HEAD")).trim();
});
afterAll(() => rm(worktreePath, { recursive: true, force: true }));

const git = (...args: string[]) => Bun.$`git -C ${worktreePath} ${args}`.text();

const step = (id: string, path: string, endLine: number): AnalysedStep => ({
	id,
	source: "agent",
	ranges: [{ path, side: "new", startLine: 1, endLine }],
});
const analyse = (change: Partial<Parameters<typeof analyseCode>[0]> = {}) =>
	analyseCode({
		worktreePath,
		headSha,
		steps: [step("ring", "bell.ts", 3), step("open", "door.ts", 2)],
		signal: new AbortController().signal,
		...change,
	});

/** The analyses that this test process started and that still run. */
async function running(): Promise<string[]> {
	// Not `Bun.$`: with an output as large as this, it sometimes never ends.
	const ps = Bun.spawn(["ps", "-A", "-o", "ppid=,command="], {
		stdout: "pipe",
	});
	const all = await new Response(ps.stdout).text();
	return all
		.split("\n")
		.filter(
			(line) =>
				line.trim().startsWith(`${process.pid} `) &&
				line.includes(CODE_COMMAND),
		);
}

test("finds links in the second process, and leaves the repo unchanged", async () => {
	const before = process.env.GIT_DIR;
	// Git sets this in a hook. The analysis must still read the worktree.
	process.env.GIT_DIR = "/missing";
	const analysis = await analyse().finally(() => {
		if (before === undefined) delete process.env.GIT_DIR;
		else process.env.GIT_DIR = before;
	});
	expect(analysis).toMatchObject({
		status: "ready",
		facts: {
			links: [{ from: "open", to: "ring", kind: "calls", source: "code" }],
			blocks: [{ path: "bell.ts", startLine: 1, endLine: 3 }],
		},
	});
	expect(await git("status", "--porcelain", "--ignored")).toBe("");
	expect(await running()).toEqual([]);
});

test("reads an answer that is larger than a pipe can hold", async () => {
	const analysis = await analyse({
		steps: [step("many", "many.ts", 3)],
		limits: { ...LIMITS, timeMs: 4_000 },
	});
	expect(
		analysis.status === "ready" ? analysis.facts.blocks.length : analysis,
	).toBe(MANY);
});

test("gives no result for a worktree at another commit", async () => {
	expect(await analyse({ headSha: "0".repeat(40) })).toEqual({
		status: "none",
		reason: "failed",
	});
});

test("starts no process for a change in another language", async () => {
	const analysis = analyse({ steps: [step("page", "page.py", 3)] });
	expect(await running()).toEqual([]);
	expect(await analysis).toEqual({ status: "none", reason: "no-typescript" });
});

test("stops the process at the time limit", async () => {
	expect(await analyse({ limits: { ...LIMITS, timeMs: 1 } })).toEqual({
		status: "none",
		reason: "time",
	});
	expect(await running()).toEqual([]);
});

test("stops the process at the memory limit", async () => {
	expect(await analyse({ limits: { ...LIMITS, memoryKb: 1 } })).toEqual({
		status: "none",
		reason: "memory",
	});
	expect(await running()).toEqual([]);
});

test("stops the process when the build stops", async () => {
	const stop = new AbortController();
	const analysis = analyse({ signal: stop.signal });
	expect(await running()).toHaveLength(1);
	stop.abort();
	expect(await analysis).toEqual({ status: "none", reason: "failed" });
	expect(await running()).toEqual([]);
});
