import { PortError } from "../../core/errors";
import type {
	AddWorktreeInput,
	CommitMeta,
	DiffOptions,
	FileDiff,
	LogQuery,
	Vcs,
	WorktreeInfo,
} from "../../ports/vcs";

export interface GitExecResult {
	stdout: string;
	stderr: string;
	exitCode: number;
}

export type GitExec = (args: string[], cwd?: string) => Promise<GitExecResult>;

async function defaultExec(
	args: string[],
	cwd?: string,
): Promise<GitExecResult> {
	const proc = Bun.spawn(["git", "-c", "core.quotePath=false", ...args], {
		stdout: "pipe",
		stderr: "pipe",
		cwd,
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { stdout, stderr, exitCode };
}

const SEP = "\x1f";

interface NumstatEntry {
	path: string;
	oldPath?: string;
	insertions: number;
	deletions: number;
}

/**
 * Parses `git diff --numstat -z`. Paths are verbatim. A moved file has an empty
 * path column, followed by its old and new paths as separate NUL fields.
 */
function parseNumstat(text: string): NumstatEntry[] {
	const entries: NumstatEntry[] = [];
	const fields = text.split("\0");
	for (let i = 0; i < fields.length; i++) {
		const [insertions, deletions, ...rest] = (fields[i] ?? "").split("\t");
		if (rest.length === 0) continue;
		const stat = {
			insertions: Number(insertions) || 0,
			deletions: Number(deletions) || 0,
		};
		const path = rest.join("\t");
		if (path) {
			entries.push({ path, ...stat });
			continue;
		}
		const oldPath = fields[++i];
		const newPath = fields[++i];
		if (oldPath && newPath) entries.push({ path: newPath, oldPath, ...stat });
	}
	return entries;
}

const PATH_ESCAPES: Record<string, string> = {
	"\x07": "\\a",
	"\b": "\\b",
	"\t": "\\t",
	"\n": "\\n",
	"\v": "\\v",
	"\f": "\\f",
	"\r": "\\r",
	'"': '\\"',
	"\\": "\\\\",
};

/** Quotes a path as git does in patch headers with `core.quotePath=false`. */
function quotePath(path: string): string {
	const escaped = path.replace(/["\\]|\p{Cc}/gu, (char) => {
		const code = char.charCodeAt(0);
		if (code >= 0x80) return char;
		return PATH_ESCAPES[char] ?? `\\${code.toString(8).padStart(3, "0")}`;
	});
	return escaped === path ? path : `"${escaped}"`;
}

function patchHeader(oldPath: string, newPath: string): string {
	return `diff --git ${quotePath(`a/${oldPath}`)} ${quotePath(`b/${newPath}`)}`;
}

/** Splits a multi-file patch into one patch per file, keyed by header line. */
function parseUnifiedDiff(text: string): Map<string, string> {
	const map = new Map<string, string>();
	// Every content line has a prefix, so only a header can start this way.
	for (const part of `\n${text}`.split("\ndiff --git ").slice(1)) {
		const patch = `diff --git ${part}`.trimEnd();
		const end = patch.indexOf("\n");
		map.set(end < 0 ? patch : patch.slice(0, end), patch);
	}
	return map;
}

function toFileDiffs(numstat: string, patch: string): FileDiff[] {
	const patches = parseUnifiedDiff(patch);
	return parseNumstat(numstat).map((entry) => ({
		...entry,
		statOnly: false,
		patch:
			patches.get(patchHeader(entry.oldPath ?? entry.path, entry.path)) ?? null,
	}));
}

/** The worktrees of the repository, without the main one. */
export function parseWorktreePorcelain(
	text: string,
	repoRoot: string,
): WorktreeInfo[] {
	return text
		.split("\n")
		.filter((line) => line.startsWith("worktree "))
		.map((line) => ({ path: line.slice("worktree ".length).trim() }))
		.filter(({ path }) => path !== repoRoot);
}

export class GitAdapter implements Vcs {
	constructor(private readonly execFn: GitExec = defaultExec) {}

	private async run(args: string[], cwd?: string): Promise<string> {
		const result = await this.execFn(args, cwd);
		if (result.exitCode !== 0) {
			throw new PortError(
				result.stderr.trim() || `git ${args.join(" ")} failed`,
				result.stderr,
				result.exitCode,
			);
		}
		return result.stdout;
	}

	async cloneRepo(remoteUrl: string, destination: string): Promise<void> {
		await this.run(["clone", remoteUrl, destination]);
	}

	async fetchRef(repoRoot: string, remote: string, ref: string): Promise<void> {
		await this.run(["fetch", remote, ref], repoRoot);
	}

	async mergeBase(repoRoot: string, a: string, b: string): Promise<string> {
		return (await this.run(["merge-base", a, b], repoRoot)).trim();
	}

	async addWorktree(input: AddWorktreeInput): Promise<void> {
		await this.run(
			["worktree", "add", "--detach", input.path, input.sha],
			input.repoRoot,
		);
	}

	async diffRange(
		repoRoot: string,
		from: string,
		to: string,
		options?: DiffOptions,
	): Promise<FileDiff[]> {
		const diffArgs = [
			"diff",
			from,
			to,
			...(options?.ignoreWhitespace === true ? ["--ignore-all-space"] : []),
		];
		const [numstat, patch] = await Promise.all([
			this.run([...diffArgs, "--numstat", "-z"], repoRoot),
			this.run(diffArgs, repoRoot),
		]);
		return toFileDiffs(numstat, patch);
	}

	async remoteUrl(repoRoot: string, remote: string): Promise<string | null> {
		const result = await this.execFn(["remote", "get-url", remote], repoRoot);
		if (result.exitCode !== 0) return null;
		const url = result.stdout.trim();
		return url.length > 0 ? url : null;
	}

	async readFileAtRevision(
		repoRoot: string,
		revision: string,
		path: string,
	): Promise<string | null> {
		const result = await this.execFn(["show", `${revision}:${path}`], repoRoot);
		return result.exitCode === 0 ? result.stdout : null;
	}

	async log(opts: LogQuery): Promise<CommitMeta[]> {
		const args = ["log", `--pretty=format:%H${SEP}%s${SEP}%an${SEP}%aI`];
		if (opts.maxCount) args.push(`-n${opts.maxCount}`);
		if (opts.base) args.push(`${opts.base}..${opts.head ?? "HEAD"}`);
		const out = await this.run(args, opts.cwd);
		return parseCommitLog(out);
	}

	async worktrees(repoRoot: string): Promise<WorktreeInfo[]> {
		const result = await this.execFn(
			["worktree", "list", "--porcelain"],
			repoRoot,
		);
		if (result.exitCode !== 0) return [];
		return parseWorktreePorcelain(result.stdout, repoRoot);
	}

	async forceRemoveWorktree(path: string, repoRoot: string): Promise<void> {
		const result = await this.execFn(
			["worktree", "remove", "--force", path],
			repoRoot,
		);
		if (result.exitCode !== 0) {
			throw new PortError(
				result.stderr.trim() || `git worktree remove --force ${path} failed`,
				result.stderr,
				result.exitCode,
			);
		}
	}
}

function parseCommitLog(text: string): CommitMeta[] {
	return text
		.split("\n")
		.filter((line) => line.trim().length > 0)
		.map((line) => {
			const [sha, subject, author, date] = line.split(SEP);
			return {
				sha: sha ?? "",
				subject: subject ?? "",
				author: author ?? "",
				date: date ?? "",
			};
		});
}
