import { z } from "zod";
import { AgentEffortSchema, isAgentEffort } from "../agent/effort";
import {
	PROMPT_NAMES,
	PresetNameSchema,
	type PromptName,
} from "../prompts/defaults";
import { PROMPT_AGENT_NAMES } from "../prompts/frontmatter";

/** Connection details for a named provider. The map key is the provider identity. */
export const OllamaProviderSchema = z.object({
	baseUrl: z.string().min(1),
	provider: z.literal("ollama").optional(),
});
export const PiProviderSchema = z.object({
	binary: z.string().min(1),
	provider: z.literal("pi").optional(),
	projectRoot: z.string().optional(),
});
export const ProviderProfileSchema = z.union([
	OllamaProviderSchema,
	PiProviderSchema,
]);
export type ProviderProfile = z.infer<typeof ProviderProfileSchema>;

export const ModelRouteSchema = z.object({
	provider: z.string().min(1),
	name: z.string().min(1),
});
export type ModelRoute = z.infer<typeof ModelRouteSchema>;

export const ModelsConfigSchema = z.object({
	commit: ModelRouteSchema,
	mergeRequest: ModelRouteSchema,
});
export const ReviewBabysitterConfigSchema = z
	.object({
		intervalSeconds: z.number().int().min(60).default(900),
		scheduleTimes: z
			.array(
				z
					.string()
					.regex(
						/^([01]\d|2[0-3]):[0-5]\d$/,
						'scheduleTimes entries must be 24-hour "HH:MM" local times',
					),
			)
			.min(1)
			.refine(
				(times) => new Set(times).size === times.length,
				"scheduleTimes must not repeat a time",
			)
			.optional(),
		assignees: z.array(z.string().min(1)).min(1),
		aiReviewerUsername: z.string().min(1),
		promptFile: z.string().min(1),
		model: z.string().min(1),
		webhookUrlEnv: z.string().min(1),
		maxChangedLines: z.number().int().nonnegative().default(250),
		maxChangedFiles: z.number().int().nonnegative().default(10),
		denyPathsByProject: z.record(z.string().min(1), z.array(z.string().min(1))),
	})
	.strict();
export type ReviewBabysitterConfig = z.infer<
	typeof ReviewBabysitterConfigSchema
>;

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

/** Unknown config keys are stripped for forward compatibility across feature branches. */
export const ConfigSchema = z.object({
	providers: z.record(z.string().min(1), ProviderProfileSchema),
	models: ModelsConfigSchema,
	jira: z.object({
		enabled: z.boolean().default(false),
		url: z.string().optional(),
		email: z.string().optional(),
		apiKey: z.string().optional(),
		branchPattern: z.string().default("[A-Z]+-[0-9]+"),
	}),
	diff: z.object({ ignore: z.array(z.string()).default([]) }),
	dynamicEnvRepos: z.array(z.string()).optional(),
	dynamicEnvScript: z.string().optional(),
	autoReviewer: z.object({ username: z.string() }).optional(),
	worktreePrune: z.object({ baseDir: z.string().min(1) }).optional(),
	review: ReviewConfigSchema,
	prompts: PromptPresetsSchema.default({}),
	appearance: AppearanceConfigSchema.optional(),
	agentPanel: AgentPanelLayoutSchema.optional(),
	reviewBabysitter: ReviewBabysitterConfigSchema.optional(),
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

export type RoutingPurpose = "commit" | "mergeRequest";

export function resolveLlmProvider(
	config: Config,
	purpose: RoutingPurpose,
): { providerKey: string; providerProfile: ProviderProfile; model: string } {
	const legacy = config as Config & {
		ollama?: { commitModel?: string; baseUrl?: string };
		llm?: Record<string, string>;
	};
	if (
		(!config.models || !(config.models as Record<string, unknown>).commit) &&
		legacy.ollama &&
		legacy.llm
	) {
		const providerKey = legacy.llm[purpose] ?? "ollama";
		return {
			providerKey,
			providerProfile: {
				provider: "ollama",
				baseUrl: legacy.ollama.baseUrl ?? "http://localhost:11434",
			},
			model: legacy.ollama.commitModel ?? "llama3.1",
		};
	}
	if (
		!(config.models as Record<string, unknown> | undefined)?.commit &&
		legacy.llm &&
		config.providers
	) {
		const providerKey = legacy.llm[purpose] ?? "ollama";
		const providerProfile = config.providers[providerKey];
		if (!providerProfile) {
			throw new Error(`provider '${providerKey}' is not defined in providers`);
		}
		const legacyModels = config.models as unknown as Record<string, unknown>;
		return {
			providerKey,
			providerProfile,
			model: String(legacyModels.default ?? ""),
		};
	}
	const route = config.models[purpose];
	const providerProfile = config.providers[route.provider];
	if (!providerProfile) {
		throw new Error(
			`provider '${route.provider}' referenced in models.${purpose} but not defined in providers`,
		);
	}
	return { providerKey: route.provider, providerProfile, model: route.name };
}

/** Validate every configured route with a useful path. */
export function validateModelProviders(config: Config): void {
	const routes: Array<[string, ModelRoute]> = [
		["models.commit", config.models.commit],
		["models.mergeRequest", config.models.mergeRequest],
	];
	for (const [path, route] of routes) {
		if (!config.providers[route.provider]) {
			throw new Error(
				`provider '${route.provider}' referenced in ${path} but not defined in providers`,
			);
		}
	}
}
