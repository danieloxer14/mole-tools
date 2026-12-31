import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PortError } from "../../core/errors";
import {
	CONFIG_TEMPLATE,
	CONFIG_TEMPLATE_TEXT,
	loadConfig,
	updateConfig,
} from "./loader";
import { resolveLlmProvider } from "./schema";

let dir: string;
const staleReviewKey = ["mr", "Review"].join("");
const staleLoopKey = ["ra", "lph"].join("");

async function configPath(): Promise<string> {
	dir = await mkdtemp(join(tmpdir(), "mole-tools-config-"));
	return join(dir, "config.json");
}

afterEach(async () => {
	if (dir) await rm(dir, { recursive: true, force: true });
});

describe("loadConfig", () => {
	test("documents only surviving model routes in the template", () => {
		expect(CONFIG_TEMPLATE_TEXT).toContain(
			'"mergeRequest": { "provider": "ollama", "name": "gemma4:12b" }',
		);
		expect(CONFIG_TEMPLATE_TEXT).not.toContain(`"${staleReviewKey}"`);
		expect(CONFIG_TEMPLATE_TEXT).not.toContain(`"${staleLoopKey}"`);
		expect(CONFIG_TEMPLATE_TEXT).toContain(
			'// "prompts": { "commit-system": "default" }  // active prompt preset per slot (managed from the review UI)',
		);
		expect(CONFIG_TEMPLATE.models).toEqual({
			commit: { provider: "ollama", name: "gemma4:12b" },
			mergeRequest: { provider: "ollama", name: "gemma4:12b" },
		});
		expect(CONFIG_TEMPLATE.review).toEqual({
			agent: "claude",
			layerTimeoutSeconds: 600,
			largeFileLineThreshold: 800,
			maxLayerPromptBytes: 100_000,
		});
		expect(CONFIG_TEMPLATE_TEXT).toContain('"agent": "claude",');
		expect(CONFIG_TEMPLATE_TEXT).toContain(
			'"omp", "claude", or "codex"; default "claude"',
		);
		expect(CONFIG_TEMPLATE.prompts).toEqual({});
		expect(CONFIG_TEMPLATE_TEXT).toContain('// "review": {');
		expect(CONFIG_TEMPLATE_TEXT).toContain('// "reviewBabysitter": {');
		expect(CONFIG_TEMPLATE_TEXT).toContain(
			'//   // "scheduleTimes": ["09:00", "12:00", "15:00"], // exact 24-hour local times instead of intervalSeconds',
		);
		expect(CONFIG_TEMPLATE_TEXT).toContain(
			'//   "promptFile": "~/.config/mole-tools/prompts/review-babysitter.md",',
		);
		expect(CONFIG_TEMPLATE_TEXT).toContain(
			'//   "webhookUrlEnv": "SLACK_WEBHOOK_URL",',
		);
		expect(CONFIG_TEMPLATE_TEXT).toContain('//   "maxChangedLines": 250,');
		expect(CONFIG_TEMPLATE_TEXT).toContain('//   "maxChangedFiles": 10,');
		expect(CONFIG_TEMPLATE_TEXT).toContain('//   "denyPathsByProject": {');
		expect(CONFIG_TEMPLATE_TEXT).toContain(
			'//     "group/repo": ["src/auth/**", "infra/**"]',
		);
		expect(CONFIG_TEMPLATE_TEXT).not.toContain('"webhookUrl":');
	});

	test("bootstraps a template when no config file exists, then continues", async () => {
		const path = await configPath();
		const config = await loadConfig(path);
		expect(config).toEqual(CONFIG_TEMPLATE);
		expect(await Bun.file(path).exists()).toBe(true);
	});

	test("creates missing parent directories when bootstrapping", async () => {
		dir = await mkdtemp(join(tmpdir(), "mole-tools-config-"));
		const path = join(dir, "nested", "mole-tools", "config.json");
		const config = await loadConfig(path);
		expect(config).toEqual(CONFIG_TEMPLATE);
		expect(await Bun.file(path).exists()).toBe(true);
	});

	test("loads and parses a legacy ollama-only config without removed routes", async () => {
		const path = await configPath();
		const valid = {
			ollama: {
				commitModel: "custom-model",
				baseUrl: "http://localhost:11434",
			},
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
		};
		await Bun.write(path, JSON.stringify(valid));

		const config = await loadConfig(path);

		expect(config.models).toEqual({
			commit: { provider: "ollama", name: "custom-model" },
			mergeRequest: { provider: "ollama", name: "custom-model" },
		});
		expect(config.providers?.ollama).toEqual({
			provider: "ollama",
			baseUrl: "http://localhost:11434",
		});
		const legacyConfig = config as unknown as {
			llm?: Record<string, string>;
			ollama?: { commitModel?: string };
		};
		expect(legacyConfig.llm).toEqual({
			commit: "ollama",
			mergeRequest: "ollama",
		});
		expect(legacyConfig.ollama?.commitModel).toBe("custom-model");
	});
	test("preserves prompt presets through legacy normalization", async () => {
		const path = await configPath();
		const legacy = {
			ollama: {
				commitModel: "custom-model",
				baseUrl: "http://localhost:11434",
			},
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
			prompts: { "commit-system": "terse" },
		};
		await Bun.write(path, JSON.stringify(legacy));

		const config = await loadConfig(path);

		expect(config.prompts).toEqual({ "commit-system": "terse" });
	});
	test("starts with a prompt slot of a newer version, and keeps it in the file", async () => {
		const path = await configPath();
		const prompts = {
			"commit-system": "terse",
			"slot-of-a-newer-version": "own",
		};
		await Bun.write(path, JSON.stringify({ ...CONFIG_TEMPLATE, prompts }));

		const config = await loadConfig(path);
		await updateConfig({ appearance: { colorTheme: "light" } }, path);

		expect(config.prompts["commit-system"]).toBe("terse");
		const written = await Bun.file(path).json();
		expect(written.prompts).toEqual(prompts);
	});
	test("preserves appearance and agent panel through legacy normalization", async () => {
		const path = await configPath();
		const legacy = {
			ollama: {
				commitModel: "custom-model",
				baseUrl: "http://localhost:11434",
			},
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
			appearance: { colorTheme: "light" },
			agentPanel: { open: false, floating: true },
		};
		await Bun.write(path, JSON.stringify(legacy));

		const config = await loadConfig(path);

		expect(config.appearance).toEqual({ colorTheme: "light" });
		expect(config.agentPanel).toEqual({ open: false, floating: true });
	});
	test("preserves babysitter settings through legacy normalization", async () => {
		const path = await configPath();
		const reviewBabysitter = {
			intervalSeconds: 60,
			assignees: ["review-owner"],
			aiReviewerUsername: "ai-reviewer",
			promptFile: "~/.config/mole-tools/prompts/review-babysitter.md",
			model: "model-name",
			webhookUrlEnv: "SLACK_WEBHOOK_URL",
			maxChangedLines: 0,
			maxChangedFiles: 0,
			denyPathsByProject: { "group/repo": [] },
		};
		const legacy = {
			ollama: {
				commitModel: "custom-model",
				baseUrl: "http://localhost:11434",
			},
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
			reviewBabysitter,
		};
		await Bun.write(path, JSON.stringify(legacy));

		const config = await loadConfig(path);

		expect(config.reviewBabysitter).toEqual(reviewBabysitter);
		expect(config.models).toEqual({
			commit: { provider: "ollama", name: "custom-model" },
			mergeRequest: { provider: "ollama", name: "custom-model" },
		});
	});
	test("preserves scheduleTimes through legacy normalization", async () => {
		const path = await configPath();
		const reviewBabysitter = {
			scheduleTimes: ["09:00", "12:00", "15:00"],
			assignees: ["review-owner"],
			aiReviewerUsername: "ai-reviewer",
			promptFile: "~/.config/mole-tools/prompts/review-babysitter.md",
			model: "model-name",
			webhookUrlEnv: "SLACK_WEBHOOK_URL",
			maxChangedLines: 0,
			maxChangedFiles: 0,
			denyPathsByProject: { "group/repo": [] },
		};
		await Bun.write(
			path,
			JSON.stringify({
				ollama: {
					commitModel: "custom-model",
					baseUrl: "http://localhost:11434",
				},
				jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
				diff: { ignore: [] },
				reviewBabysitter,
			}),
		);

		const config = await loadConfig(path);

		expect(config.reviewBabysitter).toMatchObject({
			scheduleTimes: ["09:00", "12:00", "15:00"],
			intervalSeconds: 900,
		});
	});
	test("preserves updates through legacy normalization and partial persistence", async () => {
		const path = await configPath();
		const legacy = {
			ollama: {
				commitModel: "custom-model",
				baseUrl: "http://localhost:11434",
			},
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
			updates: { lastShownVersion: "0.9.0" },
		};
		await Bun.write(path, JSON.stringify(legacy));

		const migrated = await loadConfig(path);
		expect(migrated.updates).toEqual({ lastShownVersion: "0.9.0" });

		await updateConfig({ updates: { lastShownVersion: "0.10.1" } }, path);
		const persisted = await loadConfig(path);
		expect(persisted.updates).toEqual({ lastShownVersion: "0.10.1" });
		expect(persisted.models).toEqual(migrated.models);
	});

	test("throws a precise error for a bad config key", async () => {
		const path = await configPath();
		await Bun.write(path, JSON.stringify({ ollama: { commitModel: 123 } }));
		await expect(loadConfig(path)).rejects.toThrow(PortError);
		await expect(loadConfig(path)).rejects.toThrow(/ollama\.commitModel/);
	});

	test("ignores stale model routes", async () => {
		const path = await configPath();
		const stale = {
			providers: {
				ollama: { provider: "ollama", baseUrl: "http://localhost:11434" },
			},
			models: {
				commit: { provider: "ollama", name: "llama3.1" },
				mergeRequest: { provider: "ollama", name: "llama3.1" },
				[staleReviewKey]: { provider: "ollama", name: "llama3.1" },
			},
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
		};
		await Bun.write(path, JSON.stringify(stale));

		const config = await loadConfig(path);

		expect(config.models).toEqual({
			commit: { provider: "ollama", name: "llama3.1" },
			mergeRequest: { provider: "ollama", name: "llama3.1" },
		});
	});

	test("loads new provider-based config format", async () => {
		const path = await configPath();
		const valid = {
			providers: {
				ollama: { provider: "ollama", baseUrl: "http://localhost:11434" },
			},
			models: {
				commit: { provider: "ollama", name: "llama3.1" },
				mergeRequest: { provider: "ollama", name: "llama3.1" },
			},
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
		} as const;
		await Bun.write(path, JSON.stringify(valid));

		const config = await loadConfig(path);

		expect(config.providers).toEqual(valid.providers);
		expect(config.models).toEqual(valid.models);
	});
	test("loads previously supported worktree prune settings", async () => {
		const path = await configPath();
		const valid = {
			providers: {
				ollama: { provider: "ollama", baseUrl: "http://localhost:11434" },
			},
			models: {
				commit: { provider: "ollama", name: "llama3.1" },
				mergeRequest: { provider: "ollama", name: "llama3.1" },
			},
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
			worktreePrune: { baseDir: "/tmp/repos" },
		} as const;
		await Bun.write(path, JSON.stringify(valid));

		const config = await loadConfig(path);

		expect(config.worktreePrune).toEqual(valid.worktreePrune);
	});
	test("loads optional review agent settings with defaults", async () => {
		const path = await configPath();
		const valid = {
			providers: {
				ollama: { provider: "ollama", baseUrl: "http://localhost:11434" },
			},
			models: {
				commit: { provider: "ollama", name: "llama3.1" },
				mergeRequest: { provider: "ollama", name: "llama3.1" },
			},
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
			review: {
				agent: "claude",
				binary: "claude-custom",
				model: "review-model",
				layerTimeoutSeconds: 30,
				largeFileLineThreshold: 200,
				maxLayerPromptBytes: 80_000,
			},
		} as const;
		await Bun.write(path, JSON.stringify(valid));

		const config = await loadConfig(path);

		expect(config.review).toEqual(valid.review);
	});

	test("ignores unknown review settings", async () => {
		const path = await configPath();
		await Bun.write(
			path,
			JSON.stringify({
				providers: {
					ollama: {
						provider: "ollama",
						baseUrl: "http://localhost:11434",
					},
				},
				models: {
					commit: { provider: "ollama", name: "llama3.1" },
					mergeRequest: { provider: "ollama", name: "llama3.1" },
				},
				jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
				diff: { ignore: [] },
				review: { agent: "omp", unsupported: true },
			}),
		);

		const config = await loadConfig(path);

		expect(config.review).toEqual({
			agent: "omp",
			layerTimeoutSeconds: 600,
			largeFileLineThreshold: 800,
			maxLayerPromptBytes: 100_000,
		});
	});

	test("migrates provider and legacy llm config without removed routes", async () => {
		const path = await configPath();
		const legacy = {
			providers: {
				ollama: { provider: "ollama", baseUrl: "http://localhost:11434" },
			},
			llm: { commit: "ollama", mergeRequest: "ollama", [staleLoopKey]: "pi" },
			models: { default: "llama3.1" },
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
		};
		await Bun.write(path, JSON.stringify(legacy));

		const config = await loadConfig(path);

		expect(config.models).toEqual({
			commit: { provider: "ollama", name: "llama3.1" },
			mergeRequest: { provider: "ollama", name: "llama3.1" },
		});
	});

	test("migrates legacy ollama-only config to new format with providers", async () => {
		const path = await configPath();
		const legacy = {
			ollama: {
				commitModel: "llama3.1",
				baseUrl: "http://localhost:11434",
			},
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
		};
		await Bun.write(path, JSON.stringify(legacy));

		const config = await loadConfig(path);
		expect(config).toBeDefined();
		const ollama = config.providers?.ollama;
		expect(
			ollama && "baseUrl" in ollama && typeof ollama.baseUrl === "string"
				? ollama.baseUrl
				: undefined,
		).toBe("http://localhost:11434");
	});
});

describe("resolveLlmProvider", () => {
	test("resolves commit provider from routing config", () => {
		const config = CONFIG_TEMPLATE;
		const result = resolveLlmProvider(config, "commit");
		expect(result.providerKey).toBe("ollama");
	});

	test("falls back to legacy ollama section when no providers defined", () => {
		const config = {
			ollama: { commitModel: "llama3.1", baseUrl: "http://localhost:11434" },
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" },
			diff: { ignore: [] },
			llm: { commit: "ollama", mergeRequest: "ollama" } as const,
		} as never;
		const result = resolveLlmProvider(config, "commit");
		expect(result.providerKey).toBe("ollama");
		expect(result.providerProfile).toEqual({
			provider: "ollama",
			baseUrl: "http://localhost:11434",
		});
		expect(result.model).toBe("llama3.1");
	});

	test("returns the configured model for each surviving feature purpose", () => {
		const config = {
			providers: {
				ollama: {
					provider: "ollama" as const,
					baseUrl: "http://localhost:11434",
				},
				pix: { provider: "pi" as const, binary: "pi" },
			},
			models: {
				commit: { provider: "ollama", name: "commit-model" },
				mergeRequest: { provider: "pix", name: "merge-model" },
			} as const,
			diff: { ignore: [] },
			jira: { enabled: false, branchPattern: "[A-Z]+-[0-9]+" } as const,
			review: {
				agent: "omp" as const,
				layerTimeoutSeconds: 600,
				largeFileLineThreshold: 800,
				maxLayerPromptBytes: 100_000,
			},
			prompts: {},
		};
		const commit = resolveLlmProvider(config, "commit");
		expect(commit.providerProfile.provider).toBe("ollama");
		expect(commit.model).toBe("commit-model");

		const mergeRequest = resolveLlmProvider(config, "mergeRequest");
		expect(mergeRequest.providerKey).toBe("pix");
		expect(mergeRequest.model).toBe("merge-model");
	});
});
