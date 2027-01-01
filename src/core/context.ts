import { ClaudeAgentAdapter } from "../adapters/agent/claude";
import { CodexAgentAdapter } from "../adapters/agent/codex";
import type { AgentEffort } from "../adapters/agent/effort";
import { OmpAgentAdapter } from "../adapters/agent/omp";
import type { Config } from "../adapters/config/schema";
import { GhAdapter } from "../adapters/git-host/gh";
import { GlabAdapter } from "../adapters/git-host/glab";
import { JiraAdapter } from "../adapters/issue-tracker/jira";
import type { PromptAgentName } from "../adapters/prompts/frontmatter";
import { GitAdapter } from "../adapters/vcs/git";
import type { GitHost, GitHostProvider } from "../ports/git-host";
import type { IssueTracker } from "../ports/issue-tracker";
import type { ReviewAgent } from "../ports/review-agent";
import type { UiPort } from "../ports/ui";
import type { Vcs } from "../ports/vcs";
export interface ReviewAgentOverride {
	agent?: PromptAgentName;
	binary?: string | null;
	model?: string;
	effort?: AgentEffort | null;
}

export interface Context {
	config: Config;
	ui: UiPort;
	vcs: Vcs;
	createReviewAgent(override?: ReviewAgentOverride): ReviewAgent;
	issues: IssueTracker | null;
	gitHostFor(provider: GitHostProvider): GitHost;
}

export function resolveReviewAgentConfig(
	config: Config,
	override?: ReviewAgentOverride,
): {
	agent: PromptAgentName;
	binary: string;
	model?: string;
	effort?: AgentEffort;
} {
	const configured = config.review?.agent ?? "claude";
	const agent = override?.agent ?? configured;
	const binary =
		override && "binary" in override
			? (override.binary ?? agent)
			: agent === configured
				? (config.review?.binary ?? agent)
				: agent;
	const model = override ? override.model : config.review?.model;
	const effort = override
		? (override.effort ?? undefined)
		: config.review?.effort;
	return {
		agent,
		binary,
		model,
		...(effort === undefined ? {} : { effort }),
	};
}

function buildReviewAgent(
	config: Config,
	override?: ReviewAgentOverride,
): ReviewAgent {
	const { agent, binary, model, effort } = resolveReviewAgentConfig(
		config,
		override,
	);

	if (agent === "claude") {
		return new ClaudeAgentAdapter({ binary, model, effort });
	}
	if (agent === "codex") {
		return new CodexAgentAdapter({ binary, model, effort });
	}
	return new OmpAgentAdapter({ binary, model, effort });
}

export function buildContext(input: {
	config: Config;
	ui: UiPort;
	reviewAgent?: ReviewAgent;
}): Context {
	const { config, ui, reviewAgent } = input;
	const gitHosts: Record<GitHostProvider, GitHost> = {
		gitlab: new GlabAdapter(),
		github: new GhAdapter(),
	};

	return {
		config,
		ui,
		vcs: new GitAdapter(),
		createReviewAgent: (override?: ReviewAgentOverride) =>
			reviewAgent ?? buildReviewAgent(config, override),
		issues:
			config.jira.enabled && config.jira.url && config.jira.apiKey
				? new JiraAdapter({
						url: config.jira.url,
						apiKey: config.jira.apiKey,
						email: config.jira.email,
					})
				: null,
		gitHostFor: (provider) => gitHosts[provider],
	};
}
