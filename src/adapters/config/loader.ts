import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { PortError } from "../../core/errors";
import { stripJsonComments } from "../../shared/jsonc";
import { type Config, ConfigSchema, validateModelProviders } from "./schema";

export function defaultConfigPath(): string {
	return join(homedir(), ".config", "mole-tools", "config.json");
}

export const CONFIG_TEMPLATE_TEXT = `{
  "providers": {
    "ollama": {
      "baseUrl": "http://localhost:11434"
    },
    "pi": {
      "binary": "pi"
    }
  },
  "models": {
    "commit": { "provider": "ollama", "name": "gemma4:12b" },
    "mergeRequest": { "provider": "ollama", "name": "gemma4:12b" }
  },
  "jira": {
    "enabled": false,
    "branchPattern": "[A-Z]+-[0-9]+"
    // "url": "https://your-domain.atlassian.net"   // Jira base URL, required when jira.enabled is true
    // "email": "you@example.com"                    // account email; set this for Jira Cloud (Basic auth)
    // "apiKey": "your-api-token"                    // Jira API token
  },
  "diff": {
    "ignore": ["*.lock", "pnpm-lock.yaml", "bun.lockb", "package-lock.json", "*.snap"]
  }
  // "prompts": { "commit-system": "default" }  // active prompt preset per slot (managed from the review UI)
  // "dynamicEnvRepos": ["org/repo"]                  // repos offered the "create dynamic env" option
  // "dynamicEnvScript": "hack/local/dynamic-env.sh"  // handoff script for configured repositories
  // "autoReviewer": { "username": "your-handle" },   // presence enables the "add auto-reviewer?" question
  // "worktreePrune": {                               // persisted base directory for worktree-prune
  //   "baseDir": "~/repos"                          // scanned for Git repos and extra worktrees
  // }
  // "review": {
  //   "agent": "claude",                         // "omp", "claude", or "codex"; default "claude"
  //   // "binary": "claude",                      // optional executable override
  //   // "model": "model-name",                   // optional model for the selected agent
  //   "layerTimeoutSeconds": 600,
  //   "largeFileLineThreshold": 800,
  //   "maxLayerPromptBytes": 100000                 // UTF-8 input budget for one layer run
  // }
  // "reviewBabysitter": {
  //   "intervalSeconds": 900,
  //   // "scheduleTimes": ["09:00", "12:00", "15:00"], // exact 24-hour local times instead of intervalSeconds
  //   "assignees": ["review-owner"],
  //   "aiReviewerUsername": "ai-reviewer",
  //   "promptFile": "~/.config/mole-tools/prompts/review-babysitter.md",
  //   "model": "model-name",
  //   "webhookUrlEnv": "SLACK_WEBHOOK_URL",
  //   "maxChangedLines": 250,
  //   "maxChangedFiles": 10,
  //   "denyPathsByProject": {
  //     "group/repo": ["src/auth/**", "infra/**"]
  //   }
  // }
}
`;

export const CONFIG_TEMPLATE: Config = ConfigSchema.parse(
	JSON.parse(stripJsonComments(CONFIG_TEMPLATE_TEXT)),
);

export async function writeTemplate(path: string): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await Bun.write(path, CONFIG_TEMPLATE_TEXT);
}

function formatZodIssues(
	issues: { path: PropertyKey[]; message: string }[],
): string {
	return issues
		.map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
		.join("; ");
}

export async function loadConfig(
	path: string = defaultConfigPath(),
): Promise<Config> {
	const file = Bun.file(path);
	if (!(await file.exists())) {
		await writeTemplate(path);
		console.log(`No config found. Wrote default template to ${path}`);
		return CONFIG_TEMPLATE;
	}

	const raw: unknown = JSON.parse(stripJsonComments(await file.text()));
	if (
		raw &&
		typeof raw === "object" &&
		"ollama" in raw &&
		(raw as { ollama?: { commitModel?: unknown } }).ollama?.commitModel !==
			undefined &&
		typeof (raw as { ollama: { commitModel?: unknown } }).ollama.commitModel !==
			"string"
	) {
		throw new PortError(
			`Invalid config at ${path}: ollama.commitModel: Invalid input`,
		);
	}
	const normalized = normalizeConfig(raw);

	// Try parsing as-is first (new format)
	const directResult = ConfigSchema.safeParse(normalized);
	if (directResult.success) {
		try {
			if (
				!(
					raw &&
					typeof raw === "object" &&
					((raw as Record<string, unknown>).ollama ||
						(raw as Record<string, unknown>).llm)
				)
			) {
				validateModelProviders(directResult.data);
			}
		} catch (error) {
			throw new PortError(
				`Invalid config at ${path}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		const rawObject =
			raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
		const compatibility = rawObject.ollama
			? {
					ollama: rawObject.ollama,
					llm: { commit: "ollama", mergeRequest: "ollama" },
				}
			: rawObject.llm
				? { llm: rawObject.llm }
				: {};
		return { ...directResult.data, ...compatibility } as Config;
	}
	throw new PortError(
		`Invalid config at ${path}: ${formatZodIssues(directResult.error.issues)}`,
	);
}

function normalizeConfig(raw: unknown): unknown {
	if (!raw || typeof raw !== "object") return raw;
	const input = raw as Record<string, unknown>;
	const common = {
		jira: input.jira ?? { enabled: false },
		diff: input.diff ?? { ignore: [] },
		worktreePrune: input.worktreePrune,
		review: input.review,
		prompts: input.prompts,
		appearance: input.appearance,
		agentPanel: input.agentPanel,
		reviewBabysitter: input.reviewBabysitter,
		updates: input.updates,
	};
	if (input.ollama) {
		const ollama = input.ollama as Record<string, unknown>;
		return {
			...common,
			providers: { ollama: { provider: "ollama", baseUrl: ollama.baseUrl } },
			models: {
				commit: { provider: "ollama", name: ollama.commitModel },
				mergeRequest: { provider: "ollama", name: ollama.commitModel },
			},
		};
	}
	if (
		input.providers &&
		input.llm &&
		(input.models as Record<string, unknown>)?.default
	) {
		const llm = input.llm as Record<string, unknown>;
		const models = input.models as Record<string, unknown>;
		const route = (purpose: string) => ({
			provider: llm[purpose],
			name: models.default,
		});
		return {
			...common,
			providers: input.providers,
			models: {
				commit: route("commit"),
				mergeRequest: route("mergeRequest"),
			},
		};
	}
	return raw;
}

/** Write a partial merge back to the user's config file. */
export async function updateConfig(
	partial: Partial<Config>,
	path: string = defaultConfigPath(),
): Promise<void> {
	const existing = await loadConfig(path);
	const merged = { ...existing, ...partial };
	// Re-validate the merged shape
	const validated = ConfigSchema.parse(merged);
	validateModelProviders(validated);
	await Bun.write(path, `${JSON.stringify(validated, null, 2)}\n`);
}
