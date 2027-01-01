import type {
	CreateDiscussionInput,
	GitHost,
	HostDiscussion,
	MrApprovalState,
	MrDetail,
} from "../../src/ports/git-host";
import type { MrRef } from "../../src/shared/mr-url";

export interface FakeGitHostOptions {
	listDiscussions?: (ref: MrRef) => Promise<HostDiscussion[]>;
	fetchMr?: (ref: MrRef) => Promise<MrDetail>;
	createDiscussion?: (input: CreateDiscussionInput) => Promise<HostDiscussion>;
}

export class FakeGitHost implements GitHost {
	constructor(private readonly options: FakeGitHostOptions = {}) {}

	async fetchMr(ref: MrRef): Promise<MrDetail> {
		return (
			(await this.options.fetchMr?.(ref)) ?? {
				provider: "gitlab",
				iid: ref.iid,
				projectPath: ref.projectPath,
				title: "",
				description: "",
				webUrl: `https://${ref.host}/${ref.projectPath}/-/merge_requests/${ref.iid}`,
				author: "",
				sourceBranch: "",
				targetBranch: "",
				headSha: "",
				diffRefs: { baseSha: "", startSha: "", headSha: "" },
				state: "opened",
			}
		);
	}

	async listDiscussions(ref: MrRef): Promise<HostDiscussion[]> {
		return (await this.options.listDiscussions?.(ref)) ?? [];
	}

	async createDiscussion(
		input: CreateDiscussionInput,
	): Promise<HostDiscussion> {
		return (
			(await this.options.createDiscussion?.(input)) ?? {
				id: "fake-discussion",
				resolved: false,
				notes: [],
				position: null,
			}
		);
	}

	async fetchApprovalState(): Promise<MrApprovalState> {
		return { approved: false, currentUser: null, approvedBy: [] };
	}

	async approveMr(): Promise<MrApprovalState> {
		return this.fetchApprovalState();
	}

	async unapproveMr(): Promise<MrApprovalState> {
		return this.fetchApprovalState();
	}
}
