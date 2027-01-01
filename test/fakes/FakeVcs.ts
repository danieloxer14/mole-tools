import type {
	AddWorktreeInput,
	CommitMeta,
	DiffOptions,
	FileDiff,
	LogQuery,
	Vcs,
	WorktreeInfo,
} from "../../src/ports/vcs";
export interface FakeVcsOptions {
	branch?: string;
	repoRoot?: string;
	remoteUrl?: string | null;
	staged?: boolean;
	diff?: FileDiff[];
	commitError?: Error;
	pushError?: Error;
	cloneError?: Error;
	fetchError?: Error;
	mergeBaseError?: Error;
	addWorktreeError?: Error;
	diffRangeError?: Error;
	rangeDiff?: FileDiff[];
	diffRange?: FileDiff[];
	diffRangeIgnoringWhitespace?: FileDiff[];
	log?: CommitMeta[];
	mergeBase?: string;
	worktrees?: WorktreeInfo[];
}

export class FakeVcs implements Vcs {
	committedMessages: string[] = [];
	pushCalls: { setUpstream: boolean; branch: string }[] = [];
	forceWorktreeCalls: { path: string; repoRoot: string }[] = [];
	cloneCalls: { remoteUrl: string; destination: string }[] = [];
	fetchRefCalls: { repoRoot: string; remote: string; ref: string }[] = [];
	mergeBaseCalls: { repoRoot: string; a: string; b: string }[] = [];
	addWorktreeCalls: AddWorktreeInput[] = [];
	diffRangeCalls: {
		repoRoot: string;
		from: string;
		to: string;
		options?: DiffOptions;
	}[] = [];
	remoteUrlCalls: { repoRoot: string; remote: string }[] = [];
	logCalls: LogQuery[] = [];

	constructor(private readonly opts: FakeVcsOptions = {}) {}

	async currentBranch(): Promise<string> {
		return this.opts.branch ?? "feature/x";
	}

	async hasStagedChanges(): Promise<boolean> {
		return this.opts.staged ?? true;
	}

	async stagedDiff(): Promise<FileDiff[]> {
		return this.opts.diff ?? [];
	}

	async commit(message: string): Promise<{ sha: string }> {
		if (this.opts.commitError) throw this.opts.commitError;
		this.committedMessages.push(message);
		return { sha: "fakesha" };
	}

	async push(opts: { setUpstream: boolean; branch: string }): Promise<void> {
		if (this.opts.pushError) throw this.opts.pushError;
		this.pushCalls.push(opts);
	}

	async cloneRepo(remoteUrl: string, destination: string): Promise<void> {
		this.cloneCalls.push({ remoteUrl, destination });
		if (this.opts.cloneError) throw this.opts.cloneError;
	}

	async fetchRef(repoRoot: string, remote: string, ref: string): Promise<void> {
		this.fetchRefCalls.push({ repoRoot, remote, ref });
		if (this.opts.fetchError) throw this.opts.fetchError;
	}

	async mergeBase(repoRoot: string, a: string, b: string): Promise<string> {
		this.mergeBaseCalls.push({ repoRoot, a, b });
		if (this.opts.mergeBaseError) throw this.opts.mergeBaseError;
		return this.opts.mergeBase ?? "fake-merge-base";
	}

	async addWorktree(input: AddWorktreeInput): Promise<void> {
		this.addWorktreeCalls.push(input);
		if (this.opts.addWorktreeError) throw this.opts.addWorktreeError;
	}

	async diffRange(
		repoRoot: string,
		from: string,
		to: string,
		options?: DiffOptions,
	): Promise<FileDiff[]> {
		const call = { repoRoot, from, to };
		if (options === undefined) {
			this.diffRangeCalls.push(call);
		} else {
			this.diffRangeCalls.push({ ...call, options });
		}
		if (this.opts.diffRangeError) throw this.opts.diffRangeError;
		if (options?.ignoreWhitespace === true) {
			return (
				this.opts.diffRangeIgnoringWhitespace ??
				this.opts.diffRange ??
				this.opts.rangeDiff ??
				[]
			);
		}
		return this.opts.diffRange ?? this.opts.rangeDiff ?? [];
	}

	async remoteUrl(repoRoot: string, remote: string): Promise<string | null> {
		this.remoteUrlCalls.push({ repoRoot, remote });
		return this.opts.remoteUrl ?? null;
	}

	async log(opts: LogQuery): Promise<CommitMeta[]> {
		this.logCalls.push(opts);
		return this.opts.log ?? [];
	}

	async worktrees(_repoRoot: string): Promise<WorktreeInfo[]> {
		return this.opts.worktrees ?? [];
	}

	async forceRemoveWorktree(path: string, repoRoot: string): Promise<void> {
		this.forceWorktreeCalls.push({ path, repoRoot });
	}
}
