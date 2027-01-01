import { join } from "node:path";
import { logger } from "../../../../core/logger";
import { isCompiled } from "../../../../shared/is-compiled";
import { type Analysis, CodeFactsSchema } from "../schema";
import { isTypeScriptPath } from "./edges";
import type { AnalysedStep } from "./step-links";

/** The hidden command of the second process. It is not in the help. */
export const CODE_COMMAND = "__flows-code";

export interface CodeAnalysisInput {
	worktreePath: string;
	headSha: string;
	steps: readonly AnalysedStep[];
}

const LIMITS = { timeMs: 30_000, memoryKb: 4 * 1024 * 1024 };
const MEMORY_CHECK_MS = 1_000;

type NoAnalysis = Extract<Analysis, { status: "none" }>["reason"];
const none = (reason: NoAnalysis): Analysis => ({ status: "none", reason });

/**
 * Reads the code in a second process of this app, because the compiler can need
 * gigabytes. A failure is a value, so the build of the flows can go on without links.
 */
export async function analyseCode({
	worktreePath,
	headSha,
	steps,
	signal,
	limits = LIMITS,
}: CodeAnalysisInput & {
	signal: AbortSignal;
	limits?: typeof LIMITS;
}): Promise<Analysis> {
	const hasCode = steps.some(({ ranges }) =>
		ranges.some(({ path }) => isTypeScriptPath(path)),
	);
	if (!hasCode) return none("no-typescript");
	if (signal.aborted) return none("failed");
	try {
		const input: CodeAnalysisInput = { worktreePath, headSha, steps };
		const result = await runLimited(JSON.stringify(input), signal, limits);
		if (typeof result === "string") return none(result);
		if (result.exitCode !== 0) throw new Error(result.errors);
		const facts = CodeFactsSchema.parse(JSON.parse(result.output));
		return { status: "ready", facts };
	} catch (error) {
		logger.warn("review.flows.code-analysis.failed", { error });
		return none("failed");
	}
}

/** The output of the process, or why this stopped it. */
async function runLimited(
	input: string,
	signal: AbortSignal,
	limits: typeof LIMITS,
): Promise<{ output: string; errors: string; exitCode: number } | NoAnalysis> {
	const child = Bun.spawn([...appCommand(), CODE_COMMAND], {
		// Bun runs what a `bunfig.toml` in the current folder says, and that can be the repo.
		cwd: "/",
		// Variables such as GIT_DIR and BUN_OPTIONS change what git and Bun do.
		env: { PATH: process.env.PATH, HOME: process.env.HOME },
		stdin: new Blob([input]),
		stdout: "pipe",
		stderr: "pipe",
	});
	let stopped: NoAnalysis | null = null;
	const stop = (reason: NoAnalysis) => {
		stopped ??= reason;
		child.kill("SIGKILL");
	};
	const checkMemory = () =>
		residentKb(child.pid).then(
			(used) => {
				if (used > limits.memoryKb) stop("memory");
			},
			() => stop("failed"),
		);
	const onAbort = () => stop("failed");
	signal.addEventListener("abort", onAbort);
	const timeout = setTimeout(() => stop("time"), limits.timeMs);
	let memoryCheck = checkMemory();
	const interval = setInterval(() => {
		memoryCheck = checkMemory();
	}, MEMORY_CHECK_MS);
	try {
		const [output, errors, exitCode] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);
		return stopped ?? { output, errors, exitCode };
	} finally {
		clearTimeout(timeout);
		clearInterval(interval);
		signal.removeEventListener("abort", onAbort);
		await memoryCheck;
	}
}

/** The compiled app has its code inside. From source, Bun needs the first file. */
function appCommand(): string[] {
	return isCompiled()
		? [process.execPath]
		: [process.execPath, join(import.meta.dir, "../../../../index.tsx")];
}

/** macOS has no limit on the memory of one process, so the parent reads it. */
async function residentKb(pid: number): Promise<number> {
	const ps = Bun.spawn(["/bin/ps", "-o", "rss=", "-p", String(pid)], {
		stdout: "pipe",
		stderr: "ignore",
	});
	return Number(await new Response(ps.stdout).text());
}
