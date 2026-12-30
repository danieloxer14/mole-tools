import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseFileDiff } from "../../shared/diff-parse";
import { GitAdapter } from "./git";

async function run(cmd: string[], cwd: string): Promise<void> {
	const proc = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
	await proc.exited;
}
async function runOutput(cmd: string[], cwd: string): Promise<string> {
	const proc = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
	const stdout = await new Response(proc.stdout).text();
	await proc.exited;
	return stdout.trim();
}

function fileLines(seed: string, changed = false): string {
	const lines = Array.from({ length: 12 }, (_, i) => `${seed} line ${i + 1}`);
	if (changed) lines[5] = `${seed} edited`;
	return `${lines.join("\n")}\n`;
}

describe("GitAdapter renames (real git subprocess)", () => {
	async function diffAfterMove(
		oldPath: string,
		newPath: string,
		edit: boolean,
	) {
		const dir = await mkdtemp(join(tmpdir(), "mole-tools-git-"));
		try {
			await run(["git", "init", "-q"], dir);
			await run(["git", "config", "user.email", "test@test.com"], dir);
			await run(["git", "config", "user.name", "Test"], dir);
			// Neighbours on both sides prove that no patch leaks into another file.
			for (const path of ["0-first.txt", "zz-last.txt"]) {
				await Bun.write(join(dir, path), fileLines(path));
			}
			await Bun.write(join(dir, oldPath), fileLines("moved"));
			await run(["git", "add", "."], dir);
			await run(["git", "commit", "-qm", "base"], dir);
			const base = await runOutput(["git", "rev-parse", "HEAD"], dir);

			await rm(join(dir, oldPath));
			await mkdir(dirname(join(dir, newPath)), { recursive: true });
			await Bun.write(join(dir, newPath), fileLines("moved", edit));
			for (const path of ["0-first.txt", "zz-last.txt"]) {
				await Bun.write(join(dir, path), fileLines(path, true));
			}
			await run(["git", "add", "-A", "."], dir);
			await run(["git", "commit", "-qm", "head"], dir);
			const head = await runOutput(["git", "rev-parse", "HEAD"], dir);

			return await new GitAdapter().diffRange(dir, base, head);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}

	const editedCases: [name: string, oldPath: string, newPath: string][] = [
		["in the same folder", "src/a.txt", "src/b.txt"],
		["to another folder", "src/a.txt", "lib/a.txt"],
		["into a subfolder", "src/a.txt", "src/sub/a.txt"],
		["out of a subfolder", "src/sub/a.txt", "src/a.txt"],
		["between folders named a and b", "a/x.txt", "b/x.txt"],
		["with spaces", "docs/old name.txt", "docs/new b/name two.txt"],
		["with non-ASCII characters", "src/caf\u00e9.txt", "src/\u65e5\u672c.txt"],
		["with a literal arrow and braces", "src/p => q.txt", "src/{p => q}.txt"],
		["with characters git quotes", 'src/a"b.txt', "src/tab\there\\.txt"],
	];

	test.each(
		editedCases,
	)("keeps the diff of an edited rename %s", async (_name, oldPath, newPath) => {
		const files = await diffAfterMove(oldPath, newPath, true);

		expect(files.map((file) => file.path).sort()).toEqual(
			["0-first.txt", newPath, "zz-last.txt"].sort(),
		);
		for (const file of files) {
			const moved = file.path === newPath;
			const seed = moved ? "moved" : file.path;
			const parsed = parseFileDiff(file);
			expect(parsed).toMatchObject({
				oldPath: moved ? oldPath : file.path,
				newPath: file.path,
				status: moved ? "renamed" : "modified",
				insertions: 1,
				deletions: 1,
			});
			expect(
				parsed.hunks.flatMap((hunk) =>
					hunk.lines.filter((line) => line.kind !== "context"),
				),
			).toEqual([
				{ kind: "del", oldLine: 6, newLine: null, text: `${seed} line 6` },
				{ kind: "add", oldLine: null, newLine: 6, text: `${seed} edited` },
			]);
		}
	});

	test.each([
		["to another file name", "src/a.txt", "src/b.txt"],
		["between folders named a and b", "a/x.txt", "b/x.txt"],
	])("reports both paths of a pure rename %s", async (_name, oldPath, newPath) => {
		const files = await diffAfterMove(oldPath, newPath, false);
		const file = files.find((candidate) => candidate.path === newPath);
		if (!file) throw new Error(`no diff for ${newPath}`);

		expect(parseFileDiff(file)).toEqual({
			oldPath,
			newPath,
			status: "renamed",
			binary: false,
			insertions: 0,
			deletions: 0,
			hunks: [],
		});
	});

	test("does not mistake a file name with an arrow and braces for a rename", async () => {
		const path = "src/{x => y}.txt";
		const files = await diffAfterMove(path, path, true);
		const file = files.find((candidate) => candidate.path === path);
		if (!file) throw new Error(`no diff for ${path}`);

		const parsed = parseFileDiff(file);
		expect(parsed).toMatchObject({
			oldPath: path,
			newPath: path,
			status: "modified",
		});
		expect(parsed.hunks).toHaveLength(1);
	});
});

describe("GitAdapter (real git subprocess)", () => {
	test("stages, commits, and reads back a real repo", async () => {
		const dir = await mkdtemp(join(tmpdir(), "mole-tools-git-"));
		const originalCwd = process.cwd();
		try {
			await run(["git", "init", "-q"], dir);
			await run(["git", "config", "user.email", "test@test.com"], dir);
			await run(["git", "config", "user.name", "Test"], dir);
			await Bun.write(join(dir, "a.txt"), "hello\n");
			await run(["git", "add", "a.txt"], dir);

			process.chdir(dir);
			const git = new GitAdapter();

			expect(await git.hasStagedChanges()).toBe(true);
			const { sha } = await git.commit("feat: add a.txt");
			expect(sha).toMatch(/^[0-9a-f]{40}$/);
			expect(await git.hasStagedChanges()).toBe(false);
			expect(await git.currentBranch()).toMatch(/master|main/);
		} finally {
			process.chdir(originalCwd);
			await rm(dir, { recursive: true, force: true });
		}
	});
	test("ignoreWhitespace hides whitespace-only files but keeps substantive changes", async () => {
		const dir = await mkdtemp(join(tmpdir(), "mole-tools-git-"));
		try {
			await run(["git", "init", "-q"], dir);
			await run(["git", "config", "user.email", "test@test.com"], dir);
			await run(["git", "config", "user.name", "Test"], dir);
			await Bun.write(join(dir, "whitespace.txt"), "hello world\n");
			await Bun.write(join(dir, "substantive.txt"), "before\n");
			await run(["git", "add", "."], dir);
			await run(["git", "commit", "-qm", "base"], dir);
			const base = await runOutput(["git", "rev-parse", "HEAD"], dir);

			await Bun.write(join(dir, "whitespace.txt"), "hello  world\n");
			await Bun.write(join(dir, "substantive.txt"), "after\n");
			await run(["git", "add", "."], dir);
			await run(["git", "commit", "-qm", "head"], dir);
			const head = await runOutput(["git", "rev-parse", "HEAD"], dir);

			const git = new GitAdapter();
			const normal = await git.diffRange(dir, base, head);
			const hidden = await git.diffRange(dir, base, head, {
				ignoreWhitespace: true,
			});

			expect(normal.map(({ path }) => path).sort()).toEqual([
				"substantive.txt",
				"whitespace.txt",
			]);
			expect(hidden.map(({ path }) => path)).toEqual(["substantive.txt"]);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
