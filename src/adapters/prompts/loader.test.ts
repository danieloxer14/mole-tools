import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PortError } from "../../core/errors";
import { DEFAULT_PROMPTS } from "./defaults";
import {
	activePreset,
	listPresets,
	listVersions,
	loadPrompt,
	readPrompt,
	savePrompt,
} from "./loader";

let dir: string;

async function promptsDir(): Promise<string> {
	dir = await mkdtemp(join(tmpdir(), "mole-tools-prompts-"));
	return dir;
}

async function writeVersion(
	root: string,
	slot: string,
	preset: string,
	version: string,
	text: string,
): Promise<void> {
	const presetDir = join(root, slot, preset);
	await mkdir(presetDir, { recursive: true });
	await Bun.write(join(presetDir, version), text);
}

afterEach(async () => {
	if (dir) await rm(dir, { recursive: true, force: true });
});

describe("prompt store", () => {
	test("seeds default/001.md on first read", async () => {
		const root = await promptsDir();
		const prompt = await loadPrompt("commit-system", { dir: root });

		expect(prompt).toBe(DEFAULT_PROMPTS["commit-system"].trim());
		expect(
			await Bun.file(join(root, "commit-system", "default", "001.md")).text(),
		).toBe(DEFAULT_PROMPTS["commit-system"]);
	});
	test("seeds layer defaults without BDD output instructions", async () => {
		const root = await promptsDir();
		for (const slot of ["review-layers-code", "review-layers-plan"] as const) {
			const prompt = await loadPrompt(slot, { dir: root });
			expect(prompt).toBe(DEFAULT_PROMPTS[slot].trim());
			const promptWithoutBddProhibition = prompt.replace(
				/\b(?:don't|do not|never)\s+(?:add|include|emit|return|write|output)\s+(?:the\s+)?bdd\b/gi,
				"",
			);
			expect(promptWithoutBddProhibition).not.toMatch(
				/\bBDD\b|Given\/When\/Then/i,
			);
		}
	});

	test("refreshes the shipped default while v1 is the only version", async () => {
		const root = await promptsDir();
		const oldDefault = "Old shipped layer prompt.\n";
		await writeVersion(
			root,
			"review-layers-code",
			"default",
			"001.md",
			oldDefault,
		);

		expect(await loadPrompt("review-layers-code", { dir: root })).toBe(
			DEFAULT_PROMPTS["review-layers-code"].trim(),
		);
		expect(
			await Bun.file(
				join(root, "review-layers-code", "default", "001.md"),
			).text(),
		).toBe(DEFAULT_PROMPTS["review-layers-code"]);
	});

	test("preserves saved versions when the shipped default changes", async () => {
		const root = await promptsDir();
		const original = "Original default prompt.\n";
		const custom = "Custom layer prompt with local verification rules.\n";
		await writeVersion(
			root,
			"review-layers-code",
			"default",
			"001.md",
			original,
		);
		await writeVersion(root, "review-layers-code", "default", "002.md", custom);

		expect(await loadPrompt("review-layers-code", { dir: root })).toBe(
			custom.trim(),
		);
		expect(
			await Bun.file(
				join(root, "review-layers-code", "default", "001.md"),
			).text(),
		).toBe(original);
	});

	test("preserves flat legacy layer prompts without a migration bump", async () => {
		const root = await promptsDir();
		for (const slot of ["review-layers-code", "review-layers-plan"] as const) {
			const text =
				"Legacy layer prompt with Given/When/Then BDD instructions.\n";
			await Bun.write(join(root, `${slot}.md`), text);

			expect(await loadPrompt(slot, { dir: root })).toBe(text.trim());
			expect(await listVersions(slot, "default", root)).toEqual([1]);
			expect(await Bun.file(join(root, slot, "default", "001.md")).text()).toBe(
				text,
			);
		}
	});

	test("refreshes an existing default version when it is the only version", async () => {
		const root = await promptsDir();
		await writeVersion(
			root,
			"commit-system",
			"default",
			"001.md",
			"Old default",
		);

		const prompt = await readPrompt("commit-system", { dir: root });

		expect(prompt.text).toBe(DEFAULT_PROMPTS["commit-system"]);
		expect(prompt.version).toBe(1);
		expect(prompt.agent).toBeNull();
		expect(prompt.model).toBeNull();
		expect(prompt.effort).toBeNull();
	});

	test("seeds shipped default before appending an edited version", async () => {
		const root = await promptsDir();
		const version = await savePrompt("commit-system", {
			preset: "default",
			text: "Edited prompt",
			dir: root,
		});

		expect(version).toBe(2);
		expect(await listVersions("commit-system", "default", root)).toEqual([
			1, 2,
		]);
		expect(
			(
				await readPrompt("commit-system", {
					preset: "default",
					version: 1,
					dir: root,
				})
			).text,
		).toBe(DEFAULT_PROMPTS["commit-system"]);
		expect(
			(
				await readPrompt("commit-system", {
					preset: "default",
					version: 2,
					dir: root,
				})
			).text,
		).toBe("Edited prompt");
	});

	test("reads an explicitly requested version", async () => {
		const root = await promptsDir();
		await writeVersion(root, "review-chat", "default", "001.md", "first");
		await writeVersion(root, "review-chat", "default", "002.md", "second");

		const prompt = await readPrompt("review-chat", {
			preset: "default",
			version: 1,
			dir: root,
		});

		expect(prompt).toEqual({
			text: "first",
			preset: "default",
			version: 1,
			agent: null,
			model: null,
			effort: null,
		});
	});

	test("saves and reads version metadata", async () => {
		const root = await promptsDir();
		const version = await savePrompt("review-chat", {
			preset: "default",
			text: "Metadata prompt",
			agent: "omp",
			model: "sonnet",
			effort: "high",
			dir: root,
		});

		expect(version).toBe(2);
		expect(
			await Bun.file(join(root, "review-chat", "default", "002.md")).text(),
		).toBe(
			"---\nagent: omp\nmodel: sonnet\neffort: high\n---\nMetadata prompt",
		);
		expect(
			await readPrompt("review-chat", {
				preset: "default",
				version,
				dir: root,
			}),
		).toEqual({
			text: "Metadata prompt",
			preset: "default",
			version: 2,
			agent: "omp",
			model: "sonnet",
			effort: "high",
		});
	});

	test("loadPrompt strips frontmatter", async () => {
		const root = await promptsDir();
		await savePrompt("review-chat", {
			preset: "default",
			text: "  Prompt body  \n",
			agent: "claude",
			model: "haiku",
			dir: root,
		});

		expect(await loadPrompt("review-chat", { dir: root })).toBe("Prompt body");
	});

	test("files without frontmatter inherit", async () => {
		const root = await promptsDir();
		await writeVersion(root, "review-chat", "default", "001.md", "Prompt body");

		const prompt = await readPrompt("review-chat", { dir: root });
		expect(prompt.agent).toBeNull();
		expect(prompt.model).toBeNull();
		expect(prompt.effort).toBeNull();
	});

	test("older frontmatter versions without effort load with null", async () => {
		const root = await promptsDir();
		await writeVersion(
			root,
			"review-chat",
			"default",
			"001.md",
			"---\nagent: omp\nmodel: sonnet\n---\nPrompt body",
		);

		expect(await readPrompt("review-chat", { dir: root })).toMatchObject({
			agent: "omp",
			model: "sonnet",
			effort: null,
			text: "Prompt body",
		});
	});

	test("keeps prior prompt version when appending a version fails", async () => {
		const root = await promptsDir();
		const presetDir = join(root, "review-chat", "default");
		await writeVersion(
			root,
			"review-chat",
			"default",
			"001.md",
			"Stable version",
		);
		await mkdir(join(presetDir, "002.md"));

		await expect(
			savePrompt("review-chat", {
				preset: "default",
				text: "Incomplete version",
				agent: "omp",
				effort: "high",
				dir: root,
			}),
		).rejects.toThrow();

		expect(
			await readPrompt("review-chat", {
				preset: "default",
				version: 1,
				dir: root,
			}),
		).toMatchObject({ text: "Stable version", effort: null });
		expect(await listVersions("review-chat", "default", root)).toEqual([1]);
		expect((await readdir(presetDir)).sort()).toEqual(["001.md", "002.md"]);
	});

	test("lists default and extra presets in sorted order", async () => {
		const root = await promptsDir();
		await mkdir(join(root, "review-chat", "zeta"), { recursive: true });
		await mkdir(join(root, "review-chat", "alpha"), { recursive: true });

		expect(await listPresets("review-chat", root)).toEqual([
			"alpha",
			"default",
			"zeta",
		]);
	});

	test("lists version numbers in ascending order", async () => {
		const root = await promptsDir();
		await writeVersion(root, "review-chat", "default", "010.md", "ten");
		await writeVersion(root, "review-chat", "default", "002.md", "two");
		await writeVersion(root, "review-chat", "default", "001.md", "one");
		await writeVersion(root, "review-chat", "default", "notes.md", "ignored");

		expect(await listVersions("review-chat", "default", root)).toEqual([
			1, 2, 10,
		]);
	});

	test("migrates a flat slot file into default/001.md", async () => {
		const root = await promptsDir();
		const text = "Legacy commit prompt\n";
		await Bun.write(join(root, "commit-system.md"), text);

		expect(await loadPrompt("commit-system", { dir: root })).toBe(text.trim());
		expect(
			await Bun.file(join(root, "commit-system", "default", "001.md")).text(),
		).toBe(text);
	});

	test("migrates mr-system.md into mr-code when mr-code.md is absent", async () => {
		const root = await promptsDir();
		const text = "Legacy MR code prompt\n";
		await Bun.write(join(root, "mr-system.md"), text);

		expect(await loadPrompt("mr-code", { dir: root })).toBe(text.trim());
		expect(
			await Bun.file(join(root, "mr-code", "default", "001.md")).text(),
		).toBe(text);
	});
	test("prefers mr-code.md when both legacy flat files exist", async () => {
		const root = await promptsDir();
		await Bun.write(join(root, "mr-code.md"), "Current code prompt\n");
		await Bun.write(join(root, "mr-system.md"), "Legacy code prompt\n");

		expect(await loadPrompt("mr-code", { dir: root })).toBe(
			"Current code prompt",
		);
		expect(
			await Bun.file(join(root, "mr-code", "default", "001.md")).text(),
		).toBe("Current code prompt\n");
	});

	test("rejects invalid preset names", async () => {
		const root = await promptsDir();
		await expect(
			savePrompt("commit-system", {
				preset: "Bad Name",
				text: "invalid",
				dir: root,
			}),
		).rejects.toThrow("Invalid preset name");
	});

	test("throws PortError for a missing preset", async () => {
		const root = await promptsDir();
		await expect(
			readPrompt("commit-system", { preset: "custom", dir: root }),
		).rejects.toThrow(PortError);
		await expect(
			readPrompt("commit-system", { preset: "custom", dir: root }),
		).rejects.toThrow("Prompt preset 'custom' not found for commit-system");
	});
	test("throws PortError for a missing version", async () => {
		const root = await promptsDir();
		await expect(
			readPrompt("commit-system", { version: 2, dir: root }),
		).rejects.toThrow(PortError);
	});

	test("seeds remaining review prompts when missing", async () => {
		const dir = await promptsDir();
		await loadPrompt("review-explain-comment", { dir });
		expect(await loadPrompt("review-importance", { dir })).toBe(
			DEFAULT_PROMPTS["review-importance"].trim(),
		);
		expect(await loadPrompt("review-one-pager", { dir })).toBe(
			DEFAULT_PROMPTS["review-one-pager"].trim(),
		);
		expect(await loadPrompt("review-one-pager-chat", { dir })).toBe(
			DEFAULT_PROMPTS["review-one-pager-chat"].trim(),
		);
		for (const slot of [
			"review-explain-comment",
			"review-importance",
			"review-one-pager",
			"review-one-pager-chat",
		]) {
			expect(
				await Bun.file(join(dir, slot, "default", "001.md")).exists(),
			).toBe(true);
		}
	});

	test("defines a default for every prompt name", () => {
		expect(Object.keys(DEFAULT_PROMPTS).sort()).toEqual([
			"commit-system",
			"mr-code",
			"mr-plan",
			"review-chat",
			"review-comment-from-chat",
			"review-explain-comment",
			"review-file-summary",
			"review-flows",
			"review-importance",
			"review-layers-code",
			"review-layers-plan",
			"review-one-pager",
			"review-one-pager-chat",
		]);
		for (const value of Object.values(DEFAULT_PROMPTS)) {
			expect(typeof value).toBe("string");
			expect(value.trim().length).toBeGreaterThan(0);
		}
	});
});

describe("activePreset", () => {
	test("returns the configured preset for a slot", () => {
		expect(
			activePreset({ prompts: { "commit-system": "terse" } }, "commit-system"),
		).toBe("terse");
	});

	test("falls back to default when config, map, or slot is absent", () => {
		expect(activePreset(undefined, "commit-system")).toBe("default");
		expect(activePreset({}, "commit-system")).toBe("default");
		expect(activePreset({ prompts: {} }, "commit-system")).toBe("default");
	});
});
