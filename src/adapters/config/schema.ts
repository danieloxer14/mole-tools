import { z } from "zod";
import { AgentEffortSchema, isAgentEffort } from "../agent/effort";
import {
	PROMPT_NAMES,
	PresetNameSchema,
	type PromptName,
} from "../prompts/defaults";
import { PROMPT_AGENT_NAMES } from "../prompts/frontmatter";

export const ReviewConfigSchema = z
	.object({
		agent: z.enum(PROMPT_AGENT_NAMES).default("claude"),
		binary: z.string().min(1).optional(),
		model: z.string().min(1).optional(),
		effort: AgentEffortSchema.optional(),
		layerTimeoutSeconds: z.number().int().positive().default(600),
		largeFileLineThreshold: z.number().int().positive().default(800),
		maxLayerPromptBytes: z.number().int().positive().default(100_000),
	})
	.superRefine((review, context) => {
		if (
			review.effort !== undefined &&
			!isAgentEffort(review.agent, review.effort, review.model)
		) {
			context.addIssue({
				code: "custom",
				path: ["effort"],
				message: `Unsupported effort for ${review.agent}`,
			});
		}
	})
	.default({
		agent: "claude",
		layerTimeoutSeconds: 600,
		largeFileLineThreshold: 800,
		maxLayerPromptBytes: 100_000,
	});
export const ColorThemeSchema = z.enum(["default", "light"]);
export type ColorTheme = z.infer<typeof ColorThemeSchema>;
export const AppearanceConfigSchema = z.object({
	colorTheme: ColorThemeSchema.default("default"),
});

/** Where the review UI shows its agent panel. */
export const AgentPanelLayoutSchema = z.object({
	open: z.boolean().default(true),
	floating: z.boolean().default(false),
});
export type AgentPanelLayout = z.infer<typeof AgentPanelLayoutSchema>;

/**
 * The active preset of each prompt slot. A slot that only a newer version knows is kept:
 * the app does not use it, and must still start with it.
 */
const PromptPresetsSchema = z.looseObject(
	Object.fromEntries(
		PROMPT_NAMES.map((name) => [name, PresetNameSchema.optional()]),
	) as Record<PromptName, z.ZodOptional<typeof PresetNameSchema>>,
);

/**
 * Settings that this version does not know are stripped from the result, not from the file.
 * `jira` and `diff` have defaults: a config of an early version can lack them.
 */
export const ConfigSchema = z.object({
	jira: z
		.object({
			enabled: z.boolean().default(false),
			url: z.string().optional(),
			email: z.string().optional(),
			apiKey: z.string().optional(),
			branchPattern: z.string().default("[A-Z]+-[0-9]+"),
		})
		.prefault({}),
	diff: z.object({ ignore: z.array(z.string()).default([]) }).prefault({}),
	review: ReviewConfigSchema,
	prompts: PromptPresetsSchema.default({}),
	appearance: AppearanceConfigSchema.optional(),
	agentPanel: AgentPanelLayoutSchema.optional(),
	updates: z
		.object({
			lastShownVersion: z
				.string()
				.regex(/^\d+\.\d+\.\d+$/)
				.refine((version) => version === version.trim()),
		})
		.optional(),
});
export type Config = z.infer<typeof ConfigSchema>;
