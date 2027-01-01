import { describe, expect, test } from "bun:test";
import { ConfigSchema } from "./schema";

const baseConfig = {
	jira: { enabled: false },
	diff: { ignore: [] },
} as const;

describe("config schema", () => {
	test("defaults prompt presets to an empty map and round-trips entries", () => {
		const defaults = ConfigSchema.parse(baseConfig);
		expect(defaults.prompts).toEqual({});

		const configured = ConfigSchema.parse({
			...baseConfig,
			prompts: { "review-chat": "terse" },
		});
		expect(configured.prompts).toEqual({ "review-chat": "terse" });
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
			prompts: { "review-chat": "../other" },
		});

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(
				result.error.issues.some((issue) => issue.path[0] === "prompts"),
			).toBe(true);
		}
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
			jira: { enabled: false, extra: true },
			review: { agent: "omp", unsupported: true },
		});

		expect(config.jira).not.toHaveProperty("extra");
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
				jira: { enabled: "yes" },
			}).success,
		).toBe(false);
	});
});
