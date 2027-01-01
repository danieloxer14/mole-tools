import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let home: string;

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "mole-tools-cli-"));
});

afterAll(async () => {
	await rm(home, { recursive: true, force: true });
});

async function moleTools(...args: string[]) {
	const proc = Bun.spawn(
		[process.execPath, join(import.meta.dir, "index.tsx"), ...args],
		{
			env: { PATH: process.env.PATH, HOME: home },
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { stdout, stderr, exitCode };
}

describe("mole-tools command line", () => {
	test.each([
		[["commit"]],
		[["commit", "--auto"]],
		[["help", "review"]],
		[["commit", "--help"]],
	])("rejects the unknown command in %j", async (args) => {
		const { stdout, stderr, exitCode } = await moleTools(...args);

		expect(stderr).toBe(`Unknown command: ${args[0]}\n`);
		expect(stdout).toContain("$ mole-tools <command> [options]");
		expect(exitCode).toBe(1);
	});

	test("does not succeed when an unknown option takes the command", async () => {
		const { stdout, exitCode } = await moleTools("--auto", "commit");

		expect(stdout).toContain("$ mole-tools <command> [options]");
		expect(exitCode).toBe(1);
	});

	test.each([[[]], [["--help"]]])("shows the usage for %j", async (args) => {
		const { stdout, stderr, exitCode } = await moleTools(...args);

		expect(stdout).toContain("review <url>");
		expect(stderr).toBe("");
		expect(exitCode).toBe(0);
	});

	test.each([
		[["review", "--help"]],
		[["review", "https://gitlab.com/g/p/-/merge_requests/1", "--help"]],
	])("shows the review options for %j", async (args) => {
		const { stdout, stderr, exitCode } = await moleTools(...args);

		expect(stdout).toContain("$ mole-tools review <url>");
		for (const option of ["--mode <value>", "--no-open", "--refresh"])
			expect(stdout).toContain(option);
		expect(stderr).toBe("");
		expect(exitCode).toBe(0);
	});

	test("rejects an unknown review mode before it reads the config", async () => {
		const { stderr, exitCode } = await moleTools(
			"review",
			"https://gitlab.com/g/p/-/merge_requests/1",
			"--mode",
			"other",
		);

		expect(stderr).toContain("mode");
		expect(exitCode).toBe(1);
		expect(
			await Bun.file(
				join(home, ".config", "mole-tools", "config.json"),
			).exists(),
		).toBe(false);
	});
});
