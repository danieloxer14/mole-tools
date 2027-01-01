import { join } from "node:path";
import { z } from "zod";
import { updateConfig } from "../../adapters/config/loader";
import {
	FeatureFlagStore,
	featureFlagsPath,
} from "../../adapters/feature-flags/store";
import { promptsDir } from "../../adapters/prompts/loader";
import { SkillStore, skillsDir } from "../../adapters/skills/store";
import type { Context } from "../../core/context";
import type { Feature } from "../../core/feature";
import type { GitHost, HostDiscussion } from "../../ports/git-host";
import { parseFileDiffs } from "../../shared/diff-parse";
import { gitHostTargetForReview } from "../../shared/git-host-target";
import { type MrRef, parseReviewUrl } from "../../shared/mr-url";
import { Recorder } from "./analytics/recorder";
import { analyticsPath } from "./analytics/store";
import { openBrowser } from "./open-browser";
import type { ReviewFileRequest } from "./routes";
import { createReviewServer } from "./server";
import {
	type ReviewMergeRequest,
	type ReviewSetupResult,
	setupReview,
} from "./setup";
import type { ReviewState } from "./state";
import { ReviewStore } from "./store";
import { checkForUpdate } from "./version-check";

export interface ReviewFlowResult extends ReviewSetupResult {
	discussions: HostDiscussion[];
	getDiscussions: () => Promise<HostDiscussion[]>;
	mr: ReviewMergeRequest;
	ref: MrRef;
	host: GitHost;
}

export const reviewArgs = z.object({
	url: z
		.string()
		.min(1)
		.describe("Full GitLab merge request or GitHub pull request URL"),
	mode: z
		.enum(["code", "plan"])
		.optional()
		.describe("Review lens: code diff or change plan (defaults to code)"),
	noOpen: z.boolean().default(false).describe("Do not open a browser"),
	refresh: z
		.boolean()
		.default(false)
		.describe("Re-sync to the current MR head before opening"),
});

export type ReviewArgs = z.infer<typeof reviewArgs>;

export async function runReviewFlow(
	ctx: Context,
	args: ReviewArgs,
): Promise<ReviewFlowResult> {
	const { provider, ref } = parseReviewUrl(args.url);
	const host = ctx.gitHostFor(gitHostTargetForReview(provider, ref));
	const mr = await host.fetchMr(ref);
	let discussions: HostDiscussion[] = [];
	try {
		discussions = await host.listDiscussions(ref);
	} catch {
		// Discussions are supplementary; keep review startup available offline.
	}
	const result = await setupReview({
		vcs: ctx.vcs,
		ref,
		mr,
		mode: args.mode,
		refresh: args.refresh,
		config: ctx.config,
	});
	const getDiscussions = () => host.listDiscussions(ref);
	return {
		...result,
		discussions,
		getDiscussions,
		host,
		mr,
		ref,
	};
}

const END_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

export const reviewFeature: Feature<typeof reviewArgs, ReviewState> = {
	name: "review",
	description:
		"Interactive review of a GitLab merge request or GitHub pull request in a local web UI",
	positionals: ["url"],
	args: reviewArgs,
	help: {
		usage:
			"mole-tools review <mr-url> [--mode code|plan] [--no-open] [--refresh]",
		examples: [
			"https://gitlab.com/acme/api/-/merge_requests/42",
			"https://gitlab.com/acme/api/-/merge_requests/42 --mode plan",
			"https://github.com/acme/api/pull/42",
		],
		notes: [
			"Requires an authenticated `glab` (GitLab) or `gh` (GitHub) for the URL's host, and the configured review agent binary on PATH.",
			"Review state persists under ~/.config/mole-tools/reviews.",
			"Prompts and the review agent/model are managed from the review UI's Settings panel.",
		],
	},
	async run(ctx, args) {
		const versionStatus = checkForUpdate();
		const result = await runReviewFlow(ctx, {
			...args,
			noOpen: args.noOpen ?? false,
			refresh: args.refresh ?? false,
		});
		const host = result.host;
		const getFileContents = ctx.vcs.readFileAtRevision
			? async ({ path, revision }: ReviewFileRequest): Promise<string | null> =>
					(await ctx.vcs.readFileAtRevision?.(
						result.state.repoRoot,
						revision,
						path,
					)) ?? null
			: undefined;
		const featureFlagStore = new FeatureFlagStore(featureFlagsPath());
		const server = createReviewServer({
			analytics: new Recorder({
				path: analyticsPath(),
				isEnabled: async () => (await featureFlagStore.read()).analytics,
			}),
			syncedFrom: result.syncedFrom,
			state: result.state,
			store: new ReviewStore(result.paths),
			diff: parseFileDiffs(result.diff),
			layerDiff: result.diff,
			expandedDiff: parseFileDiffs(result.fullDiff),
			discussions: result.discussions,
			gitHost: {
				fetchMr: host.fetchMr.bind(host),
				createDiscussion: host.createDiscussion.bind(host),
				listDiscussions: host.listDiscussions.bind(host),
				fetchApprovalState: host.fetchApprovalState.bind(host),
				approveMr: host.approveMr.bind(host),
				unapproveMr: host.unapproveMr.bind(host),
				...(host.getGitLabAuthToken
					? { getGitLabAuthToken: host.getGitLabAuthToken.bind(host) }
					: {}),
			},
			ref: result.ref,
			getFileContents,
			worktreePath: result.state.worktreePath,
			reviewAgent: ctx.createReviewAgent(),
			promptSourceDir: promptsDir(),
			skillStore: new SkillStore(skillsDir()),
			featureFlagStore,
			createReviewAgent: ctx.createReviewAgent,
			persistConfig: (partial) => updateConfig(partial),
			vcs: ctx.vcs,
			issues: ctx.issues,
			config: ctx.config,
			mr: result.mr,
			paths: result.paths,
			versionStatus,
			importanceDir: join(result.paths.reviewDir, "importance"),
			onePagerDir: join(result.paths.reviewDir, "one-pager"),
			flowsDir: result.paths.flowsDir,
		});
		const address = server.start();
		// The agents of a build are other processes. They must not outlive the server.
		const endOnSignal = () => void server.stop().then(() => process.exit(1));
		for (const signal of END_SIGNALS) process.once(signal, endOnSignal);
		try {
			await ctx.ui.info(`Review URL: ${address.url}`);
			if (!args.noOpen) {
				try {
					await openBrowser(address.url);
				} catch (error) {
					await ctx.ui.warn(
						`Unable to open browser: ${error instanceof Error ? error.message : String(error)}`,
					);
				}
			}
			await ctx.ui.pause("Review server running. Press Enter to stop.");
		} finally {
			for (const signal of END_SIGNALS) process.off(signal, endOnSignal);
			await server.stop();
		}
		return result.state;
	},
};
