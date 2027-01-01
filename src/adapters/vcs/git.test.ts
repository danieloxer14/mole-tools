import { describe, expect, test } from "bun:test";
import { PortError } from "../../core/errors";
import { GitAdapter, type GitExec, type GitExecResult } from "./git";

function ok(stdout: string): GitExecResult {
	return { stdout, stderr: "", exitCode: 0 };
}

function fail(stderr: string, exitCode = 1): GitExecResult {
	return { stdout: "", stderr, exitCode };
}

function scriptedExec(
	script: Record<string, GitExecResult>,
	calls: string[][],
): GitExec {
	return async (args: string[]) => {
		calls.push(args);
		const key = args.join(" ");
		const result = script[key];
		if (!result) throw new Error(`unscripted git call: ${key}`);
		return result;
	};
}

describe("GitAdapter", () => {
	test("diffRange combines numstat and patch text per file", async () => {
		const patch = [
			"diff --git a/src/a.ts b/src/a.ts",
			"index 111..222 100644",
			"--- a/src/a.ts",
			"+++ b/src/a.ts",
			"@@ -1 +1 @@",
			"-old",
			"+new",
			"",
		].join("\n");
		const git = new GitAdapter(
			scriptedExec(
				{
					"diff base-sha head-sha --numstat -z": ok("1\t1\tsrc/a.ts\0"),
					"diff base-sha head-sha": ok(patch),
				},
				[],
			),
		);
		const diffs = await git.diffRange("/repo", "base-sha", "head-sha");
		expect(diffs).toHaveLength(1);
		expect(diffs[0]?.path).toBe("src/a.ts");
		expect(diffs[0]?.insertions).toBe(1);
		expect(diffs[0]?.deletions).toBe(1);
		expect(diffs[0]?.patch).toContain("+new");
	});

	test("diffRange preserves existing git commands without options", async () => {
		const calls: string[][] = [];
		const git = new GitAdapter(
			scriptedExec(
				{
					"diff base-sha head-sha --numstat -z": ok("1\t1\tsrc/file.ts\0"),
					"diff base-sha head-sha": ok(""),
				},
				calls,
			),
		);

		const diffs = await git.diffRange("/repo", "base-sha", "head-sha");

		expect(diffs).toEqual([
			{
				path: "src/file.ts",
				statOnly: false,
				patch: null,
				insertions: 1,
				deletions: 1,
			},
		]);
		expect(calls).toEqual([
			["diff", "base-sha", "head-sha", "--numstat", "-z"],
			["diff", "base-sha", "head-sha"],
		]);
	});

	test("diffRange adds --ignore-all-space to stats and patch commands", async () => {
		const calls: string[][] = [];
		const git = new GitAdapter(
			scriptedExec(
				{
					"diff base-sha head-sha --ignore-all-space --numstat -z": ok(
						"1\t1\tsrc/file.ts\0",
					),
					"diff base-sha head-sha --ignore-all-space": ok(""),
				},
				calls,
			),
		);

		const diffs = await git.diffRange("/repo", "base-sha", "head-sha", {
			ignoreWhitespace: true,
		});

		expect(diffs).toHaveLength(1);
		expect(calls).toEqual([
			["diff", "base-sha", "head-sha", "--ignore-all-space", "--numstat", "-z"],
			["diff", "base-sha", "head-sha", "--ignore-all-space"],
		]);
	});

	test("log reads the commits of a range in a directory", async () => {
		const line = ["abc123", "feat: x", "Alice", "2026-07-08T00:00:00Z"].join(
			"\x1f",
		);
		const cwds: (string | undefined)[] = [];
		const git = new GitAdapter(async (args, cwd) => {
			expect(args.at(-1)).toBe("old..new");
			cwds.push(cwd);
			return ok(`${line}\n${line}\n`);
		});

		const commits = await git.log({ base: "old", head: "new", cwd: "/repo" });

		expect(cwds).toEqual(["/repo"]);
		expect(commits).toHaveLength(2);
		expect(commits[0]).toEqual({
			sha: "abc123",
			subject: "feat: x",
			author: "Alice",
			date: "2026-07-08T00:00:00Z",
		});
	});

	test("a failed command keeps the message and the exit code of git", async () => {
		const git = new GitAdapter(async () => fail("fatal: no such ref\n", 128));

		await expect(git.fetchRef("/repo", "origin", "gone")).rejects.toMatchObject(
			{
				message: "fatal: no such ref",
				stderr: "fatal: no such ref\n",
				code: 128,
			},
		);
	});

	test("log respects maxCount and base options", async () => {
		const calls: string[][] = [];
		const git = new GitAdapter(
			scriptedExec(
				{
					"log --pretty=format:%H\x1f%s\x1f%an\x1f%aI -n5 main..HEAD": ok(""),
				},
				calls,
			),
		);
		const commits = await git.log({ base: "main", maxCount: 5 });
		expect(commits).toEqual([]);
		expect(calls[0]).toEqual([
			"log",
			"--pretty=format:%H\x1f%s\x1f%an\x1f%aI",
			"-n5",
			"main..HEAD",
		]);
	});

	test("worktrees lists each kind of worktree, without the main one", async () => {
		const porcelain = [
			"worktree /path/to/repo",
			"HEAD abc123",
			"branch refs/heads/main",
			"",
			"worktree /path/to/with space",
			"HEAD def456",
			"branch refs/heads/feature/x",
			"",
			"worktree /path/to/locked",
			"HEAD def456",
			"detached",
			'locked "two words\\nworktree /not/a/worktree"',
			"",
			"worktree /path/to/gone",
			"HEAD def456",
			"detached",
			"prunable gitdir file points to non-existent location",
			"",
		].join("\n");
		const git = new GitAdapter(
			scriptedExec({ "worktree list --porcelain": ok(porcelain) }, []),
		);

		expect(await git.worktrees("/path/to/repo")).toEqual([
			{ path: "/path/to/with space" },
			{ path: "/path/to/locked" },
			{ path: "/path/to/gone" },
		]);
	});

	test("worktrees returns empty array when git command fails", async () => {
		const git = new GitAdapter(
			scriptedExec(
				{ "worktree list --porcelain": fail("not a git repo", 128) },
				[],
			),
		);
		const worktrees = await git.worktrees("/nonexistent");
		expect(worktrees).toEqual([]);
	});

	test("forceRemoveWorktree runs worktree remove --force", async () => {
		const calls: string[][] = [];
		const exec: GitExec = async (args) => {
			calls.push(args);
			if (args[0] === "worktree") return ok("");
			throw new Error(`unscripted: ${args.join(" ")}`);
		};
		const git = new GitAdapter(exec);
		await git.forceRemoveWorktree("/path/to/wt", "/path/to/repo");

		expect(calls[0]).toEqual(["worktree", "remove", "--force", "/path/to/wt"]);
	});

	test("forceRemoveWorktree throws PortError on failure", async () => {
		const git = new GitAdapter(
			scriptedExec(
				{
					"worktree remove --force /path/to/wt": fail("permission denied", 1),
				},
				[],
			),
		);
		await expect(
			git.forceRemoveWorktree("/path/to/wt", "/path/to/repo"),
		).rejects.toThrow(PortError);
	});
});
