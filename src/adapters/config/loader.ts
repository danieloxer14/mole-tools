import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { PortError } from "../../core/errors";
import { stripJsonComments } from "../../shared/jsonc";
import { type Config, ConfigSchema } from "./schema";

export function defaultConfigPath(): string {
	return join(homedir(), ".config", "mole-tools", "config.json");
}

export const CONFIG_TEMPLATE_TEXT = `{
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
  // "prompts": { "review-chat": "default" }  // active prompt preset per slot (managed from the review UI)
  // "review": {
  //   "agent": "claude",                         // "omp", "claude", or "codex"; default "claude"
  //   // "binary": "claude",                      // optional executable override
  //   // "model": "model-name",                   // optional model for the selected agent
  //   "layerTimeoutSeconds": 600,
  //   "largeFileLineThreshold": 800,
  //   "maxLayerPromptBytes": 100000                 // UTF-8 input budget for one layer run
  // }
}
`;

export const CONFIG_TEMPLATE: Config = ConfigSchema.parse(
	JSON.parse(stripJsonComments(CONFIG_TEMPLATE_TEXT)),
);

async function writeTemplate(path: string): Promise<void> {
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

/** The file as it is, also with the settings that this version does not know. */
async function readSettings(path: string): Promise<unknown> {
	return JSON.parse(stripJsonComments(await Bun.file(path).text()));
}

export async function loadConfig(
	path: string = defaultConfigPath(),
): Promise<Config> {
	if (!(await Bun.file(path).exists())) {
		await writeTemplate(path);
		console.log(`No config found. Wrote default template to ${path}`);
		return CONFIG_TEMPLATE;
	}

	const result = ConfigSchema.safeParse(await readSettings(path));
	if (result.success) return result.data;
	throw new PortError(
		`Invalid config at ${path}: ${formatZodIssues(result.error.issues)}`,
	);
}

/**
 * Write a change of some sections back to the user's config file. All other settings
 * stay as they are, also those that this version does not know.
 */
export async function updateConfig(
	partial: Partial<Config>,
	path: string = defaultConfigPath(),
): Promise<void> {
	// Writes the template when there is no file, and rejects a bad one.
	await loadConfig(path);
	const stored = (await readSettings(path)) as Record<
		string,
		Record<string, unknown> | undefined
	>;
	// A review change names each of these that stays set.
	if (partial.review && stored.review) {
		const { binary, model, effort, ...kept } = stored.review;
		stored.review = kept;
	}
	for (const [section, change] of Object.entries(partial)) {
		stored[section] = { ...stored[section], ...change };
	}
	ConfigSchema.parse(stored);
	await Bun.write(path, `${JSON.stringify(stored, null, 2)}\n`);
}
