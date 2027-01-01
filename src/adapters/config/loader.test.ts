import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PortError } from "../../core/errors";
import { CONFIG_TEMPLATE_TEXT, loadConfig, updateConfig } from "./loader";

let dir: string;

async function configPath(): Promise<string> {
	dir = await mkdtemp(join(tmpdir(), "mole-tools-config-"));
	return join(dir, "config.json");
}

async function configFile(settings: unknown): Promise<string> {
	const path = await configPath();
	await Bun.write(path, JSON.stringify(settings));
	return path;
}

afterEach(async () => {
	if (dir) await rm(dir, { recursive: true, force: true });
});

const REVIEW_DEFAULTS = {
	agent: "claude" as const,
	layerTimeoutSeconds: 600,
	largeFileLineThreshold: 800,
	maxLayerPromptBytes: 100_000,
};

/** A config of version 0.15.0, with settings of the tools that are no longer there. */
const OLD_CONFIG = {
	providers: {
		ollama: { baseUrl: "http://localhost:11434" },
		pi: { binary: "pi" },
	},
	models: {
		commit: { provider: "ollama", name: "gemma4:12b" },
		mergeRequest: { provider: "not-defined", name: "gemma4:12b" },
	},
	jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
	diff: { ignore: ["*.lock"] },
	prompts: {
		"commit-system": "terse",
		"mr-code": "own",
		"review-chat": "mine",
	},
	dynamicEnvRepos: ["api"],
	dynamicEnvScript: "hack/local/dynamic-env.sh",
	autoReviewer: { username: "reviewer" },
	worktreePrune: { baseDir: "~/repos" },
	reviewBabysitter: { intervalSeconds: 1 },
	review: {
		agent: "omp",
		binary: "omp-custom",
		model: "review-model",
		effort: "high",
		ownSetting: true,
	},
};

describe("loadConfig", () => {
	test("documents the review settings in the template", () => {
		expect(CONFIG_TEMPLATE_TEXT).toContain(
			'// "prompts": { "review-chat": "default" }  // active prompt preset per slot (managed from the review UI)',
		);
		expect(CONFIG_TEMPLATE_TEXT).toContain('// "review": {');
		expect(CONFIG_TEMPLATE_TEXT).toContain(
			'"omp", "claude", or "codex"; default "claude"',
		);
	});

	test("bootstraps a template when no config file exists, then continues", async () => {
		const path = await configPath();
		const config = await loadConfig(path);
		expect(config).toEqual({
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: {
				ignore: [
					"*.lock",
					"pnpm-lock.yaml",
					"bun.lockb",
					"package-lock.json",
					"*.snap",
				],
			},
			review: REVIEW_DEFAULTS,
			prompts: {},
		});
		expect(await Bun.file(path).text()).toBe(CONFIG_TEMPLATE_TEXT);
	});

	test("creates missing parent directories when bootstrapping", async () => {
		dir = await mkdtemp(join(tmpdir(), "mole-tools-config-"));
		const path = join(dir, "nested", "mole-tools", "config.json");
		await loadConfig(path);
		expect(await Bun.file(path).text()).toBe(CONFIG_TEMPLATE_TEXT);
	});

	test("starts with the settings of removed tools, and does not change the file", async () => {
		const path = await configFile(OLD_CONFIG);

		const config = await loadConfig(path);

		expect(config.review).toEqual({
			...REVIEW_DEFAULTS,
			agent: "omp",
			binary: "omp-custom",
			model: "review-model",
			effort: "high",
		});
		expect(config.diff.ignore).toEqual(["*.lock"]);
		expect(config.prompts["review-chat"]).toBe("mine");
		expect(await Bun.file(path).json()).toEqual(OLD_CONFIG);
	});

	test.each([
		[
			"an ollama section",
			{ ollama: { commitModel: "llama3.1", baseUrl: "http://localhost" } },
		],
		[
			"providers with an llm section",
			{
				providers: { ollama: { baseUrl: "http://localhost" } },
				llm: { commit: "ollama", mergeRequest: "ollama" },
				models: { default: "llama3.1" },
			},
		],
	])("starts with an early config that has %s and no jira or diff", async (_name, early) => {
		const config = await loadConfig(await configFile(early));

		expect(config.jira).toEqual({
			enabled: false,
			branchPattern: "[A-Z]+-[0-9]+",
		});
		expect(config.diff).toEqual({ ignore: [] });
		expect(config.review).toEqual(REVIEW_DEFAULTS);
	});

	test("throws a precise error for a bad config key", async () => {
		const path = await configFile({ jira: { enabled: "yes" } });
		await expect(loadConfig(path)).rejects.toThrow(PortError);
		await expect(loadConfig(path)).rejects.toThrow(/jira\.enabled/);
	});

	test("loads optional review agent settings", async () => {
		const review = {
			agent: "claude" as const,
			binary: "claude-custom",
			model: "review-model",
			layerTimeoutSeconds: 30,
			largeFileLineThreshold: 200,
			maxLayerPromptBytes: 80_000,
		};

		const config = await loadConfig(await configFile({ review }));

		expect(config.review).toEqual(review);
	});
});

describe("updateConfig", () => {
	test("keeps all settings that a change does not name, also unknown ones", async () => {
		const path = await configFile(OLD_CONFIG);

		await updateConfig({ appearance: { colorTheme: "light" } }, path);
		await updateConfig({ updates: { lastShownVersion: "0.10.1" } }, path);

		expect(await Bun.file(path).json()).toEqual({
			...OLD_CONFIG,
			appearance: { colorTheme: "light" },
			updates: { lastShownVersion: "0.10.1" },
		});
		const config = await loadConfig(path);
		expect(config.appearance).toEqual({ colorTheme: "light" });
		expect(config.updates).toEqual({ lastShownVersion: "0.10.1" });
	});

	test("unsets what a review change leaves out, and keeps unknown review settings", async () => {
		const path = await configFile(OLD_CONFIG);

		await updateConfig({ review: REVIEW_DEFAULTS }, path);

		expect((await Bun.file(path).json()).review).toEqual({
			...REVIEW_DEFAULTS,
			ownSetting: true,
		});
	});

	test("keeps the agent panel layout", async () => {
		const path = await configFile({});

		await updateConfig({ agentPanel: { open: false, floating: true } }, path);

		expect((await loadConfig(path)).agentPanel).toEqual({
			open: false,
			floating: true,
		});
	});

	test("keeps the active preset of a prompt slot that it does not know", async () => {
		const prompts = {
			"commit-system": "terse",
			"slot-of-a-newer-version": "own",
		};
		const path = await configFile({ prompts });

		const config = await loadConfig(path);
		await updateConfig(
			{ prompts: { ...config.prompts, "review-chat": "mine" } },
			path,
		);

		expect((await Bun.file(path).json()).prompts).toEqual({
			...prompts,
			"review-chat": "mine",
		});
	});

	test("keeps the settings of a file with comments", async () => {
		const path = await configPath();
		await Bun.write(
			path,
			'{\n  // my note\n  "jira": { "enabled": false }, // off\n  "own": "a // b"\n}\n',
		);

		await updateConfig({ appearance: { colorTheme: "light" } }, path);

		expect(await Bun.file(path).json()).toEqual({
			jira: { enabled: false },
			own: "a // b",
			appearance: { colorTheme: "light" },
		});
	});

	test("does not save into an invalid config", async () => {
		const path = await configFile({ jira: { enabled: "yes" }, own: 1 });

		await expect(
			updateConfig({ appearance: { colorTheme: "light" } }, path),
		).rejects.toThrow(/jira\.enabled/);

		expect(await Bun.file(path).json()).toEqual({
			jira: { enabled: "yes" },
			own: 1,
		});
	});

	test("rejects a change that makes the config invalid, and keeps the file", async () => {
		const path = await configFile(OLD_CONFIG);

		await expect(
			updateConfig({ updates: { lastShownVersion: "not a version" } }, path),
		).rejects.toThrow();

		expect(await Bun.file(path).json()).toEqual(OLD_CONFIG);
	});
});
