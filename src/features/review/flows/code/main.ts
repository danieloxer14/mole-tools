import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CodeFacts } from "../schema";
import { blocksOf } from "./code-blocks";
import { isTypeScriptPath } from "./edges";
import type { CodeAnalysisInput } from "./process";
import { lineOwners, linkSteps } from "./step-links";
import { createTypeScriptGraph, isReadableCode } from "./typescript-graph";

/** The second process: one JSON object on stdin, and `CodeFacts` on stdout. */
export async function runCodeAnalysis(): Promise<void> {
	const input: CodeAnalysisInput = await Bun.stdin.json();
	const facts = JSON.stringify(readCodeFacts(input));
	// `Bun.write` to a pipe can stop in the middle of a large text and never end.
	const { promise, resolve } = Promise.withResolvers<void>();
	process.stdout.write(facts, () => resolve());
	await promise;
}

function readCodeFacts({
	worktreePath,
	headSha,
	steps,
}: CodeAnalysisInput): CodeFacts {
	if (git(worktreePath, "rev-parse", "HEAD").trim() !== headSha)
		throw new Error("The review worktree is not at the head of the steps");
	const owners = lineOwners(steps);
	const changed = [...owners.keys()].filter(isTypeScriptPath);
	const paths = git(worktreePath, "ls-files", "-z").split("\0");
	return {
		...linkSteps(
			steps,
			owners,
			createTypeScriptGraph(worktreePath, paths, changed),
		),
		blocks: changed.flatMap((path) => {
			const file = join(worktreePath, path);
			return isReadableCode(file)
				? blocksOf(path, readFileSync(file, "utf8"))
				: [];
		}),
	};
}

function git(worktreePath: string, ...args: string[]): string {
	const { success, stdout, stderr } = Bun.spawnSync(
		// The file monitor of git is a process that stays after the command.
		["git", "-c", "core.fsmonitor=false", "-C", worktreePath, ...args],
		{ stdout: "pipe", stderr: "pipe" },
	);
	if (!success) throw new Error(stderr.toString());
	return stdout.toString();
}
