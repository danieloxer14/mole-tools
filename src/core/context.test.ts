import { expect, test } from "bun:test";
import { FakeReviewAgent } from "../../test/fakes/FakeReviewAgent";
import { FakeUiPort } from "../../test/fakes/FakeUiPort";
import { ClaudeAgentAdapter } from "../adapters/agent/claude";
import { CodexAgentAdapter } from "../adapters/agent/codex";
import { OmpAgentAdapter } from "../adapters/agent/omp";
import { ConfigSchema } from "../adapters/config/schema";
import { GhAdapter } from "../adapters/git-host/gh";
import { GlabAdapter } from "../adapters/git-host/glab";
import { JiraAdapter } from "../adapters/issue-tracker/jira";
import { buildContext, resolveReviewAgentConfig } from "./context";

const config = ConfigSchema.parse({});

test("selects the configured review agent and accepts an override", () => {
	const defaultContext = buildContext({
		config,
		ui: new FakeUiPort(),
	});
	expect(defaultContext.createReviewAgent()).toBeInstanceOf(ClaudeAgentAdapter);

	const ompConfig = ConfigSchema.parse({
		...config,
		review: { agent: "omp" },
	});
	const ompContext = buildContext({
		config: ompConfig,
		ui: new FakeUiPort(),
	});
	expect(ompContext.createReviewAgent()).toBeInstanceOf(OmpAgentAdapter);
	expect(defaultContext.createReviewAgent({ agent: "omp" })).toBeInstanceOf(
		OmpAgentAdapter,
	);

	const claudeConfig = ConfigSchema.parse({
		...config,
		review: { agent: "claude" },
	});
	const claudeContext = buildContext({
		config: claudeConfig,
		ui: new FakeUiPort(),
	});
	expect(claudeContext.createReviewAgent()).toBeInstanceOf(ClaudeAgentAdapter);

	const codexConfig = ConfigSchema.parse({
		...config,
		review: { agent: "codex", model: "gpt-6-sol", effort: "ultra" },
	});
	const codexContext = buildContext({
		config: codexConfig,
		ui: new FakeUiPort(),
	});
	expect(codexContext.createReviewAgent()).toBeInstanceOf(CodexAgentAdapter);
	expect(resolveReviewAgentConfig(codexConfig)).toEqual({
		agent: "codex",
		binary: "codex",
		model: "gpt-6-sol",
		effort: "ultra",
	});
	expect(
		defaultContext.createReviewAgent({
			agent: "codex",
			model: "gpt-6-astra",
			effort: "high",
		}),
	).toBeInstanceOf(CodexAgentAdapter);
	expect(defaultContext.createReviewAgent({ agent: "codex" })).toBeInstanceOf(
		CodexAgentAdapter,
	);

	const fake = new FakeReviewAgent();
	const overriddenContext = buildContext({
		config: claudeConfig,
		ui: new FakeUiPort(),
		reviewAgent: fake,
	});
	expect(overriddenContext.createReviewAgent()).toBe(fake);
	expect(overriddenContext.createReviewAgent({ agent: "omp" })).toBe(fake);
});
test("override decides the model without inheriting configured model", () => {
	const configuredConfig = ConfigSchema.parse({
		...config,
		review: {
			agent: "omp",
			binary: "custom-omp",
			model: "configured-model",
		},
	});

	expect(resolveReviewAgentConfig(config)).toEqual({
		agent: "claude",
		binary: "claude",
		model: undefined,
	});

	expect(resolveReviewAgentConfig(configuredConfig)).toEqual({
		agent: "omp",
		binary: "custom-omp",
		model: "configured-model",
	});
	expect(
		resolveReviewAgentConfig(configuredConfig, {
			agent: "omp",
			binary: null,
		}),
	).toEqual({
		agent: "omp",
		binary: "omp",
		model: undefined,
	});
	expect(
		resolveReviewAgentConfig(configuredConfig, { model: "override-model" }),
	).toEqual({
		agent: "omp",
		binary: "custom-omp",
		model: "override-model",
	});
	expect(
		resolveReviewAgentConfig(configuredConfig, { agent: "claude" }),
	).toEqual({
		agent: "claude",
		binary: "claude",
		model: undefined,
	});
});

test("gives the adapter of each Git host", () => {
	const context = buildContext({ config, ui: new FakeUiPort() });

	expect(context.gitHostFor("gitlab")).toBeInstanceOf(GlabAdapter);
	expect(context.gitHostFor("github")).toBeInstanceOf(GhAdapter);
});

test.each([
	["complete settings", {}, true],
	["Jira off", { enabled: false }, false],
	["no URL", { url: undefined }, false],
	["no API key", { apiKey: undefined }, false],
])("wires Jira with %s", (_case, change, wired) => {
	const jira = {
		enabled: true,
		url: "https://jira.example.com",
		email: "me@example.com",
		apiKey: "key",
		...change,
	};
	const { issues } = buildContext({
		config: ConfigSchema.parse({ jira }),
		ui: new FakeUiPort(),
	});

	if (wired) expect(issues).toBeInstanceOf(JiraAdapter);
	else expect(issues).toBeNull();
});
