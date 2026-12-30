import { PortError } from "../../core/errors";
import type {
	AddWorktreeInput,
	CommitMeta,
	DiffOptions,
	FileDiff,
	LogQuery,
	TouchAuthor,
	Vcs,
	WorktreeInfo,
} from "../../ports/vcs";

export interface GitExecResult {
	stdout: string;
	stderr: string;
	exitCode: number;
}

export type GitExec = (
	args: string[],
	input?: string,
	cwd?: string,
) => Promise<GitExecResult>;

async function defaultExec(
	args: string[],
	input?: string,
	cwd?: string,
): Promise<GitExecResult> {
	const proc = Bun.spawn(["git", "-c", "core.quotePath=false", ...args], {
		stdin: input !== undefined ? "pipe" : undefined,
		stdout: "pipe",
		stderr: "pipe",
		cwd,
	});
	if (input !== undefined && proc.stdin && typeof proc.stdin !== "number") {
		proc.stdin.write(input);
		proc.stdin.end();
	}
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

export function parseWorktreePorcelain(
	text: string,
	repoRoot: string,
): WorktreeInfo[] {
	interface RawWt {
		path: string;
		ref: string;
		isMain: boolean;
	}
	const raw: RawWt[] = [];
	let current: RawWt | null = null;

	for (const line of text.split("\n")) {
		if (!line.trim()) {
			if (current) raw.push(current);
			current = null;
			continue;
		}

		if (line.startsWith("worktree ")) {
			if (current) raw.push(current);
			const parsedPath = line.slice("worktree ".length).trim();
			const path = parsedPath || line;
			current = { path, ref: "detached", isMain: false };
			// Path-based heuristic: the main worktree lives at the repo root,
			// linked worktrees live under .git/worktrees/<name>/
			if (path === repoRoot) current.isMain = true;
		} else if (
			line === "bare" ||
			line.startsWith("HEAD ") ||
			line.startsWith("head ")
		) {
			// Modern git uses "branch refs/heads/name"; older may use "symbolic ..."
		} else if (
			(line.startsWith("symbolic ") || line.startsWith("branch ")) &&
			current
		) {
			const refPath = line.slice(line.indexOf(" ") + 1).trim();
			current.ref = refPath.replace(/^refs\/heads\//, "");
		} else if (line.startsWith("joint ") && current) {
			current.isMain = true;
		}
	}

	if (current) raw.push(current);

	return raw
		.filter((w) => !w.isMain)
		.map((w) => ({ path: w.path, ref: w.ref }));
}

export class GitAdapter implements Vcs {
	constructor(private readonly execFn: GitExec = defaultExec) {}

	private async exec(args: string[], input?: string): Promise<GitExecResult> {
		const result = await this.execFn(args, input);
		return result;
	}

	private async execIn(
		args: string[],
		cwd: string,
		input?: string,
	): Promise<GitExecResult> {
		const result = await this.execFn(args, input, cwd);
		return result;
	}

	private async run(args: string[], input?: string): Promise<string> {
		const result = await this.exec(args, input);
		if (result.exitCode !== 0) {
			throw new PortError(
				result.stderr.trim() || `git ${args.join(" ")} failed`,
				result.stderr,
				result.exitCode,
			);
		}
		return result.stdout;
	}
	private async runIn(
		args: string[],
		cwd: string,
		input?: string,
	): Promise<string> {
		const result = await this.execIn(args, cwd, input);
		if (result.exitCode !== 0) {
			throw new PortError(
				result.stderr.trim() || `git ${args.join(" ")} failed`,
				result.stderr,
				result.exitCode,
			);
		}
		return result.stdout;
	}

	async currentBranch(): Promise<string> {
		return (await this.run(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
	}

	async defaultBranch(): Promise<string> {
		const result = await this.exec([
			"symbolic-ref",
			"refs/remotes/origin/HEAD",
		]);
		if (result.exitCode !== 0) return "main";
		return result.stdout.trim().replace(/^refs\/remotes\/origin\//, "");
	}

	async hasStagedChanges(): Promise<boolean> {
		const result = await this.exec(["diff", "--staged", "--quiet"]);
		return result.exitCode === 1;
	}

	async stagedDiff(): Promise<FileDiff[]> {
		return this.diffBetween(["--staged"]);
	}

	async rangeDiff(base: string): Promise<FileDiff[]> {
		return this.diffBetween([`${base}..HEAD`]);
	}
	async cloneRepo(remoteUrl: string, destination: string): Promise<void> {
		await this.run(["clone", remoteUrl, destination]);
	}

	async fetchRef(repoRoot: string, remote: string, ref: string): Promise<void> {
		await this.runIn(["fetch", remote, ref], repoRoot);
	}

	async mergeBase(repoRoot: string, a: string, b: string): Promise<string> {
		return (await this.runIn(["merge-base", a, b], repoRoot)).trim();
	}

	async addWorktree(input: AddWorktreeInput): Promise<void> {
		await this.runIn(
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
		return this.diffBetweenIn([from, to], repoRoot, options);
	}

	async remoteUrl(repoRoot: string, remote: string): Promise<string | null> {
		const result = await this.execIn(["remote", "get-url", remote], repoRoot);
		if (result.exitCode !== 0) return null;
		const url = result.stdout.trim();
		return url.length > 0 ? url : null;
	}

	async readFileAtRevision(
		repoRoot: string,
		revision: string,
		path: string,
	): Promise<string | null> {
		const result = await this.execIn(["show", `${revision}:${path}`], repoRoot);
		return result.exitCode === 0 ? result.stdout : null;
	}

	private async diffBetween(range: string[]): Promise<FileDiff[]> {
		const [numstat, patch] = await Promise.all([
			this.run(["diff", ...range, "--numstat", "-z"]),
			this.run(["diff", ...range]),
		]);
		return toFileDiffs(numstat, patch);
	}
	private async diffBetweenIn(
		range: string[],
		cwd: string,
		options?: DiffOptions,
	): Promise<FileDiff[]> {
		const diffArgs = [
			"diff",
			...range,
			...(options?.ignoreWhitespace === true ? ["--ignore-all-space"] : []),
		];
		const [numstat, patch] = await Promise.all([
			this.runIn([...diffArgs, "--numstat", "-z"], cwd),
			this.runIn(diffArgs, cwd),
		]);
		return toFileDiffs(numstat, patch);
	}

	async commit(message: string): Promise<{ sha: string }> {
		await this.run(["commit", "--file", "-"], message);
		const sha = (await this.run(["rev-parse", "HEAD"])).trim();
		return { sha };
	}

	async push(opts: { setUpstream: boolean; branch: string }): Promise<void> {
		if (opts.setUpstream) {
			await this.run(["push", "-u", "origin", opts.branch]);
			return;
		}
		const result = await this.exec(["push"]);
		if (result.exitCode === 0) return;
		if (/has no upstream branch/i.test(result.stderr)) {
			await this.run(["push", "-u", "origin", opts.branch]);
			return;
		}
		throw new PortError(
			result.stderr.trim() || "git push failed",
			result.stderr,
			result.exitCode,
		);
	}

	async commitsAhead(base: string): Promise<CommitMeta[]> {
		const out = await this.run([
			"log",
			`${base}..HEAD`,
			`--pretty=format:%H${SEP}%s${SEP}%an${SEP}%aI`,
		]);
		return parseCommitLog(out);
	}

	async log(opts: LogQuery): Promise<CommitMeta[]> {
		const args = ["log", `--pretty=format:%H${SEP}%s${SEP}%an${SEP}%aI`];
		if (opts.maxCount) args.push(`-n${opts.maxCount}`);
		if (opts.base) args.push(`${opts.base}..${opts.head ?? "HEAD"}`);
		const out = opts.cwd
			? await this.runIn(args, opts.cwd)
			: await this.run(args);
		return parseCommitLog(out);
	}

	async worktrees(repoRoot: string): Promise<WorktreeInfo[]> {
		const result = await this.execIn(
			["worktree", "list", "--porcelain"],
			repoRoot,
		);
		if (result.exitCode !== 0) return [];
		return parseWorktreePorcelain(result.stdout, repoRoot);
	}

	async removeWorktree(path: string, repoRoot: string): Promise<void> {
		const result = await this.execIn(["worktree", "remove", path], repoRoot);
		if (result.exitCode !== 0) {
			throw new PortError(
				result.stderr.trim() || `git worktree remove ${path} failed`,
				result.stderr,
				result.exitCode,
			);
		}
	}

	async forceRemoveWorktree(path: string, repoRoot: string): Promise<void> {
		const result = await this.execIn(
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

	async showWorktreeStatus(
		_repoRoot: string,
		worktreePath: string,
	): Promise<string> {
		const [statusResult, diffStatResult] = await Promise.all([
			this.execIn(["status", "--short"], worktreePath),
			this.execIn(["diff", "--stat"], worktreePath),
		]);

		let output = `Worktree status for ${worktreePath}:\n\nStatus (short):\n`;
		if (statusResult.stdout.trim()) {
			output += statusResult.stdout;
		} else {
			output += "(clean working tree)\n";
		}

		output += "\nDiff stat:\n";
		if (diffStatResult.stdout.trim()) {
			output += diffStatResult.stdout;
		} else {
			output += "(no differences)\n";
		}

		return output;
	}

	async mergeBaseDiff(base: string): Promise<FileDiff[]> {
		return this.diffBetween([`origin/${base}...HEAD`]);
	}

	async hasUpstream(branch: string): Promise<boolean> {
		const result = await this.exec([
			"rev-parse",
			"--abbrev-ref",
			`${branch}@{upstream}`,
		]);
		return result.exitCode === 0;
	}

	async isAheadOfUpstream(branch: string): Promise<boolean> {
		if (!(await this.hasUpstream(branch))) return false;
		const count = (
			await this.run(["rev-list", "--count", "@{upstream}..HEAD"])
		).trim();
		return parseInt(count, 10) > 0;
	}

	async changedFiles(base: string): Promise<string[]> {
		const result = await this.exec([
			"diff",
			`origin/${base}...HEAD`,
			"--diff-filter=M",
			"--name-only",
		]);
		if (result.exitCode !== 0) return [];
		return result.stdout
			.split("\n")
			.map((f) => f.trim())
			.filter((f) => f.length > 0);
	}

	async touchAuthorsForFiles(
		files: string[],
		maxCount = 200,
	): Promise<TouchAuthor[]> {
		if (files.length === 0) return [];
		const result = await this.exec([
			"log",
			`-n${maxCount}`,
			"--name-only",
			`--pretty=format:%an${SEP}%H`,
			"--",
			...files,
		]);
		const fileSet = new Set(files);
		const authorCounts = new Map<string, number>();

		if (result.exitCode !== 0) return [];

		const blocks = result.stdout.split(/\n\n+/).filter(Boolean);
		for (const block of blocks) {
			const lines = block.split("\n");
			if (lines.length < 1) continue;
			const headerLine = lines[0] ?? "";
			const parts = headerLine.split(SEP);
			if (parts.length < 2 && !fileSet.has(headerLine)) {
				continue;
			}
			// If no SEP, the whole line is a file name — not a commit header
			const [author] = parts;
			if (parts.length < 2 || !author) continue; // pure file line, skip
			const commitFiles = new Set(
				lines
					.slice(1)
					.map((f) => f.trim())
					.filter((f) => fileSet.has(f)),
			);
			if (commitFiles.size > 0) {
				const existing = authorCounts.get(author) || 0;
				authorCounts.set(author, existing + commitFiles.size);
			}
		}

		return [...authorCounts.entries()]
			.map(([author, count]) => ({ author, count }))
			.sort((a, b) => b.count - a.count);
	}

	async recentAuthors(maxCount = 100): Promise<string[]> {
		const out = await this.run(["log", `-n${maxCount}`, "--format=%an"]);
		const seen = new Set<string>();
		const result: string[] = [];
		for (const line of out.split("\n")) {
			const author = line.trim();
			if (!author) continue;
			if (!seen.has(author)) {
				seen.add(author);
				result.push(author);
			}
		}
		return result;
	}

	async repoRoot(): Promise<string> {
		return (await this.run(["rev-parse", "--show-toplevel"])).trim();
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
