import type { FileDiff } from "../ports/vcs";

type DiffLineKind = "context" | "add" | "del";

export interface DiffLine {
	kind: DiffLineKind;
	oldLine: number | null;
	newLine: number | null;
	text: string;
}

export interface DiffHunk {
	header: string;
	oldStart: number;
	oldLines: number;
	newStart: number;
	newLines: number;
	lines: DiffLine[];
}

type FileStatus = "added" | "deleted" | "modified" | "renamed";

export interface ParsedFileDiff {
	oldPath: string | null;
	newPath: string | null;
	status: FileStatus;
	binary: boolean;
	insertions: number;
	deletions: number;
	hunks: DiffHunk[];
}

function parseHunkHeader(line: string): Omit<DiffHunk, "lines"> | null {
	const match = line.match(
		/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/,
	);
	if (!match) return null;
	return {
		header: line,
		oldStart: Number(match[1]),
		oldLines: Number(match[2] ?? 1),
		newStart: Number(match[3]),
		newLines: Number(match[4] ?? 1),
	};
}

function statusForPaths(
	oldPath: string | null,
	newPath: string | null,
): FileStatus {
	if (oldPath === null) return "added";
	if (newPath === null) return "deleted";
	return oldPath === newPath ? "modified" : "renamed";
}

/** The file's path on one side of the diff. */
export function sidePath(
	file: Pick<ParsedFileDiff, "oldPath" | "newPath">,
	side: "new" | "old",
): string | null {
	return side === "new" ? file.newPath : file.oldPath;
}

/**
 * Whether a host position belongs to `file`. New paths decide when both sides
 * have one, because GitHub reports only the new path of a renamed file.
 */
export function positionInFile(
	position: { oldPath: string | null; newPath: string | null },
	file: Pick<ParsedFileDiff, "oldPath" | "newPath">,
): boolean {
	return position.newPath !== null && file.newPath !== null
		? position.newPath === file.newPath
		: position.oldPath !== null && position.oldPath === file.oldPath;
}

/**
 * Paths come from `file`, not from the patch text: patch headers quote unusual
 * names and are ambiguous when a name contains ` b/`.
 */
export function parseFileDiff(file: FileDiff): ParsedFileDiff {
	let oldPath: string | null = file.oldPath ?? file.path;
	let newPath: string | null = file.path;
	if (file.statOnly || file.patch === null) {
		return {
			oldPath,
			newPath,
			status: statusForPaths(oldPath, newPath),
			binary: false,
			insertions: file.insertions,
			deletions: file.deletions,
			hunks: [],
		};
	}

	const lines = file.patch.replace(/\r\n?/g, "\n").split("\n");
	let binary = false;
	const hunks: DiffHunk[] = [];
	let currentHunk: DiffHunk | null = null;
	let oldCursor = 0;
	let newCursor = 0;

	for (const line of lines) {
		if (/^Binary files? .* differ$/.test(line)) {
			binary = true;
			continue;
		}
		if (!currentHunk && line === "--- /dev/null") {
			oldPath = null;
			continue;
		}
		if (!currentHunk && line === "+++ /dev/null") {
			newPath = null;
			continue;
		}

		const hunkHeader = parseHunkHeader(line);
		if (hunkHeader) {
			currentHunk = { ...hunkHeader, lines: [] };
			hunks.push(currentHunk);
			oldCursor = hunkHeader.oldStart;
			newCursor = hunkHeader.newStart;
			continue;
		}
		if (!currentHunk) continue;
		if (line === "\\ No newline at end of file") {
			const previous = currentHunk.lines.at(-1);
			if (previous) previous.text += `\n${line}`;
			continue;
		}

		if (line.startsWith("+")) {
			currentHunk.lines.push({
				kind: "add",
				oldLine: null,
				newLine: newCursor,
				text: line.slice(1),
			});
			newCursor++;
			continue;
		}
		if (line.startsWith("-")) {
			currentHunk.lines.push({
				kind: "del",
				oldLine: oldCursor,
				newLine: null,
				text: line.slice(1),
			});
			oldCursor++;
			continue;
		}
		if (line.startsWith(" ")) {
			currentHunk.lines.push({
				kind: "context",
				oldLine: oldCursor,
				newLine: newCursor,
				text: line.slice(1),
			});
			oldCursor++;
			newCursor++;
		}
	}

	return {
		oldPath,
		newPath,
		status: statusForPaths(oldPath, newPath),
		binary,
		insertions: file.insertions,
		deletions: file.deletions,
		hunks: binary ? [] : hunks,
	};
}

function flattenedDiffLines(
	parsed: ParsedFileDiff,
): Array<[DiffLineKind, string]> {
	const lines: Array<[DiffLineKind, string]> = [];
	for (const hunk of parsed.hunks) {
		for (const line of hunk.lines) {
			lines.push([line.kind, line.text]);
		}
	}
	return lines;
}

export function diffContentEqual(a: FileDiff, b: FileDiff): boolean {
	const parsedA = parseFileDiff(a);
	const parsedB = parseFileDiff(b);
	if (parsedA.status !== parsedB.status || parsedA.binary !== parsedB.binary) {
		return false;
	}
	if (parsedA.hunks.length === 0 || parsedB.hunks.length === 0) {
		return (
			parsedA.hunks.length === parsedB.hunks.length &&
			a.patch === b.patch &&
			a.insertions === b.insertions &&
			a.deletions === b.deletions
		);
	}

	const linesA = flattenedDiffLines(parsedA);
	const linesB = flattenedDiffLines(parsedB);
	if (linesA.length !== linesB.length) return false;
	for (let index = 0; index < linesA.length; index++) {
		if (
			linesA[index]?.[0] !== linesB[index]?.[0] ||
			linesA[index]?.[1] !== linesB[index]?.[1]
		) {
			return false;
		}
	}
	return true;
}
export function parseFileDiffs(files: FileDiff[]): ParsedFileDiff[] {
	return files.map((file) => parseFileDiff(file));
}
