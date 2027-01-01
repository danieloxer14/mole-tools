import { ConfigSchema } from "../../src/adapters/config/schema";
import type { Context } from "../../src/core/context";
import { FakeGitHost } from "./FakeGitHost";
import { FakeReviewAgent } from "./FakeReviewAgent";
import { FakeUiPort } from "./FakeUiPort";
import { FakeVcs } from "./FakeVcs";

export function fakeContext(overrides: Partial<Context> = {}): Context {
	return {
		config: ConfigSchema.parse({}),
		ui: new FakeUiPort(),
		vcs: new FakeVcs(),
		createReviewAgent: () => new FakeReviewAgent(),
		issues: null,
		gitHostFor: () => new FakeGitHost(),
		...overrides,
	};
}
