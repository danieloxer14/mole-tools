import { describe, expect, test } from "bun:test";
import {
	ConfigSchema,
	resolveLlmProvider,
	validateModelProviders,
} from "./schema";

const baseConfig = {
	providers: {
		ollama: { provider: "ollama" as const, baseUrl: "http://localhost:11434" },
	},
	models: {
		commit: { provider: "ollama", name: "qwen3.6" },
		mergeRequest: { provider: "ollama", name: "qwen3.6" },
	},
	jira: { enabled: false },
	diff: { ignore: [] },
} as const;
const staleReviewKey = ["mr", "Review"].join("");
const staleLoopKey = ["ra", "lph"].join("");
describe("config schema", () => {
	test("accepts only commit and mergeRequest model routes", () => {
		const result = ConfigSchema.safeParse(baseConfig);

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.models).toEqual(baseConfig.models);
		}
	});
	test("defaults prompt presets to an empty map and round-trips entries", () => {
		const defaults = ConfigSchema.parse(baseConfig);
		expect(defaults.prompts).toEqual({});

		const configured = ConfigSchema.parse({
			...baseConfig,
			prompts: { "commit-system": "terse" },
		});
		expect(configured.prompts).toEqual({ "commit-system": "terse" });
	});
	test("accepts appearance color themes and defaults", () => {
		expect(
			ConfigSchema.parse({
				...baseConfig,
				appearance: { colorTheme: "light" },
			}).appearance,
		).toEqual({ colorTheme: "light" });
		expect(
			ConfigSchema.parse({ ...baseConfig, appearance: {} }).appearance,
		).toEqual({ colorTheme: "default" });
		expect(ConfigSchema.parse(baseConfig).appearance).toBeUndefined();
		expect(
			ConfigSchema.safeParse({
				...baseConfig,
				appearance: { colorTheme: "dark" },
			}).success,
		).toBe(false);
	});

	test("defaults the review agent to Claude with no forced model", () => {
		const defaults = ConfigSchema.parse(baseConfig);
		expect(defaults.review).toEqual({
			agent: "claude",
			layerTimeoutSeconds: 600,
			largeFileLineThreshold: 800,
			maxLayerPromptBytes: 100_000,
		});
	});

	test("accepts Codex as the configured review agent", () => {
		const config = ConfigSchema.parse({
			...baseConfig,
			review: { agent: "codex" },
		});

		expect(config.review.agent).toBe("codex");
	});

	test("rejects a bad preset name of a known prompt slot", () => {
		const result = ConfigSchema.safeParse({
			...baseConfig,
			prompts: { "commit-system": "../other" },
		});

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(
				result.error.issues.some((issue) => issue.path[0] === "prompts"),
			).toBe(true);
		}
	});

	test("ignores unknown model routes", () => {
		const config = ConfigSchema.parse({
			...baseConfig,
			models: {
				...baseConfig.models,
				[staleReviewKey]: baseConfig.models.commit,
				[staleLoopKey]: { init: baseConfig.models.commit },
			},
		});

		expect(config.models).toEqual(baseConfig.models);
	});

	test("accepts absent and strict shown update versions", () => {
		expect(ConfigSchema.parse(baseConfig)).not.toHaveProperty("updates");

		const config = ConfigSchema.parse({
			...baseConfig,
			updates: { lastShownVersion: "0.10.1" },
		});
		expect(config.updates).toEqual({ lastShownVersion: "0.10.1" });
	});

	test("rejects non-strict shown update versions", () => {
		for (const lastShownVersion of ["v1.2.3", "1.2", "1.2.3-beta", "1.2.3\n"]) {
			expect(
				ConfigSchema.safeParse({
					...baseConfig,
					updates: { lastShownVersion },
				}).success,
			).toBe(false);
		}
		expect(
			ConfigSchema.safeParse({
				...baseConfig,
				updates: { lastShownVersion: 123 },
			}).success,
		).toBe(false);
	});

	test("ignores unknown keys at every config level", () => {
		const config = ConfigSchema.parse({
			...baseConfig,
			extra: true,
			providers: {
				ollama: {
					...baseConfig.providers.ollama,
					extra: true,
				},
			},
			models: {
				...baseConfig.models,
				commit: { ...baseConfig.models.commit, extra: true },
			},
			review: { agent: "omp", unsupported: true },
		});

		expect(config.providers.ollama).toEqual(baseConfig.providers.ollama);
		expect(config.models.commit).toEqual(baseConfig.models.commit);
		expect(config.review).toEqual({
			agent: "omp",
			layerTimeoutSeconds: 600,
			largeFileLineThreshold: 800,
			maxLayerPromptBytes: 100_000,
		});
		expect(config).not.toHaveProperty("extra");
	});

	test("keeps rejecting invalid known values", () => {
		expect(
			ConfigSchema.safeParse({
				...baseConfig,
				models: {
					...baseConfig.models,
					commit: { provider: "ollama", name: 123 },
				},
			}).success,
		).toBe(false);
	});

	test("ignores removed top-level review settings", () => {
		const config = ConfigSchema.parse({
			...baseConfig,
			[staleReviewKey]: { concurrency: 2 },
		});

		expect(config).not.toHaveProperty(staleReviewKey);
	});

	test("validates configured providers for surviving routes", () => {
		const config = ConfigSchema.parse({
			...baseConfig,
			models: {
				...baseConfig.models,
				mergeRequest: { provider: "missing", name: "review-model" },
			},
		});

		expect(() => validateModelProviders(config)).toThrow("models.mergeRequest");
	});

	test("resolves the configured merge request provider", () => {
		const config = ConfigSchema.parse({
			...baseConfig,
			models: {
				...baseConfig.models,
				mergeRequest: { provider: "ollama", name: "review-model" },
			},
		});

		expect(resolveLlmProvider(config, "mergeRequest")).toMatchObject({
			providerKey: "ollama",
			model: "review-model",
		});
	});
});
