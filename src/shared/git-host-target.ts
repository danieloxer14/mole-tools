import type { GitHostProvider, GitHostTarget } from "../ports/git-host";
import type { MrRef } from "./mr-url";

export function gitHostTargetForReview(
	provider: GitHostProvider,
	ref: MrRef,
): GitHostTarget {
	return provider === "github"
		? { provider, host: ref.host }
		: { provider: "gitlab" };
}
