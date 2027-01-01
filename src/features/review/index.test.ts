import { expect, test } from "bun:test";
import { FakeGitHost } from "../../../test/fakes/FakeGitHost";
import { fakeContext } from "../../../test/fakes/fakeContext";
import type { GitHostProvider } from "../../ports/git-host";
import { runReviewFlow } from "./index";

test.each<[GitHostProvider, string, string]>([
	["github", "https://github.com/o/r/pull/42", "github.com"],
	["github", "https://ghe.example.com/o/r/pull/42", "ghe.example.com"],
	["gitlab", "https://gitlab.com/g/p/-/merge_requests/42", "gitlab.com"],
])("asks the %s host for %s", async (provider, url, host) => {
	const asked: GitHostProvider[] = [];
	const ctx = fakeContext({
		gitHostFor: (provider) => {
			asked.push(provider);
			return new FakeGitHost({
				fetchMr: async (ref) => {
					throw new Error(`asked ${ref.host}`);
				},
			});
		},
	});

	await expect(
		runReviewFlow(ctx, { url, noOpen: true, refresh: false }),
	).rejects.toThrow(`asked ${host}`);
	expect(asked).toEqual([provider]);
});
