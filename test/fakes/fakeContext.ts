import { CONFIG_TEMPLATE } from "../../src/adapters/config/loader";
import type { Config, RoutingPurpose } from "../../src/adapters/config/schema";
import type { Context } from "../../src/core/context";
import type { GitHost, GitHostTarget } from "../../src/ports/git-host";
import type { IssueTracker } from "../../src/ports/issue-tracker";
import type { Llm } from "../../src/ports/llm";
import type { ReviewAgent } from "../../src/ports/review-agent";
import type { UiPort } from "../../src/ports/ui";
import type { Vcs } from "../../src/ports/vcs";
import { FakeGitHost } from "./FakeGitHost";
import { FakeLlm } from "./FakeLlm";
import { FakeReviewAgent } from "./FakeReviewAgent";
import { FakeUiPort } from "./FakeUiPort";
import { FakeVcs } from "./FakeVcs";

export function fakeContext(
	overrides: {
		config?: Config;
		ui?: UiPort;
		vcs?: Vcs;
		llm?: Llm;
		reviewAgent?: ReviewAgent;
		issues?: IssueTracker | null;
		gitHost?: GitHost;
		gitHostFor?: (target: GitHostTarget) => GitHost;
	} = {},
): Context {
	const llm = overrides.llm ?? new FakeLlm();
	const gitHost = overrides.gitHost ?? new FakeGitHost();
	const reviewAgent = overrides.reviewAgent ?? new FakeReviewAgent();
	return {
		config: overrides.config ?? CONFIG_TEMPLATE,
		ui: overrides.ui ?? new FakeUiPort(),
		vcs: overrides.vcs ?? new FakeVcs(),
		llm,
		createReviewAgent: () => reviewAgent,
		getLlmFor: (_purpose: RoutingPurpose): Llm => llm,
		issues: overrides.issues !== undefined ? overrides.issues : null,
		gitHostFor: overrides.gitHostFor ?? (() => gitHost),
	};
}
