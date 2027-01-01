import type { FileDiff } from "../ports/vcs";

/** If `diff.ignore` of the config hides a file. */
export function ignoreMatcher(
	ignoreGlobs: readonly string[],
): (path: string) => boolean {
	const globs = ignoreGlobs.map((glob) => new Bun.Glob(glob));
	return (path) => globs.some((glob) => glob.match(path));
}

export function filterDiff(
	files: FileDiff[],
	ignoreGlobs: string[],
): FileDiff[] {
	const isIgnored = ignoreMatcher(ignoreGlobs);
	return files.map((file) => {
		if (!isIgnored(file.path)) return file;
		return { ...file, statOnly: true, patch: null };
	});
}
