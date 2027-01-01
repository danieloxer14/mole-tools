import { firstLine } from "../../../shared/diff-context";
import type { ParsedFileDiff } from "../../../shared/diff-parse";
import type { FlowStep, FlowsContent } from "./schema";
import { type ChangedLine, filePath, lineKey, linesOf } from "./step-lines";
import type { SavedFlows } from "./store";

/** The files of the diff that a step has lines of. */
function filesOf(
	step: FlowStep,
	diff: readonly ParsedFileDiff[],
): ParsedFileDiff[] {
	return diff.filter(
		(file) =>
			step.files.some(({ path }) => path === filePath(file)) ||
			step.ranges.some(
				({ path, side }) =>
					path === (side === "new" ? file.newPath : file.oldPath),
			),
	);
}

/**
 * The viewed files of the review after a change of some steps. A file is viewed when all
 * its steps are, and no longer when the user takes the mark of one away. So a new mark on a
 * step never takes away a mark that the user set in Code.
 */
export function viewedFilesAfter(
	viewedFiles: readonly string[],
	{ steps, viewed }: Pick<FlowsContent, "steps" | "viewed">,
	diff: readonly ParsedFileDiff[],
	changedSteps: readonly string[],
): string[] {
	const pathsOf = (filter: (step: FlowStep) => boolean) =>
		new Set(
			steps.filter(filter).flatMap((step) => filesOf(step, diff).map(filePath)),
		);
	const isViewed = ({ id }: FlowStep) => viewed[id] !== undefined;
	const isChanged = ({ id }: FlowStep) => changedSteps.includes(id);
	const left = pathsOf((step) => !isViewed(step));
	const lost = pathsOf((step) => isChanged(step) && !isViewed(step));
	const done = [...pathsOf(isChanged)].filter((path) => !left.has(path));
	return [
		...new Set([...viewedFiles.filter((path) => !lost.has(path)), ...done]),
	];
}

/** What git changed from the revision of the old flows to the one of the new flows. */
export interface RevisionChanges {
	head: readonly ParsedFileDiff[];
	base: readonly ParsedFileDiff[];
}

/** Where a line was before the changes. Null when it is new. */
function lineBefore(
	changes: readonly ParsedFileDiff[],
	place: ChangedLine,
): ChangedLine | null {
	const file = changes.find(({ newPath }) => newPath === place.path);
	if (!file) return place;
	const { oldPath, hunks } = file;
	if (oldPath === null) return null;
	// A change that git cannot show by line, or a file that only has a new name.
	if (hunks.length === 0)
		return file.binary || file.insertions + file.deletions > 0
			? null
			: { ...place, path: oldPath };
	let moved = 0;
	for (const hunk of hunks) {
		const start = firstLine(hunk.newStart, hunk.newLines);
		if (place.line < start) break;
		if (place.line < start + hunk.newLines) {
			const line = hunk.lines.find(({ newLine }) => newLine === place.line);
			return line?.oldLine
				? { ...place, path: oldPath, line: line.oldLine }
				: null;
		}
		moved += hunk.oldLines - hunk.newLines;
	}
	return { ...place, path: oldPath, line: place.line + moved };
}

/** Also when the changes delete the file, or give it another name. */
const touches = (changes: readonly ParsedFileDiff[], path: string) =>
	changes.some(({ oldPath, newPath }) => oldPath === path || newPath === path);

/**
 * The marks that new steps keep. A step keeps one when each of its lines was in a viewed
 * step, so titles, commits and the split of the steps do not matter.
 */
export function keptMarks(
	old: SavedFlows,
	steps: readonly FlowStep[],
	diff: readonly ParsedFileDiff[],
	changes: RevisionChanges,
): FlowsContent["viewed"] {
	const lines = new Map<string, string>();
	const files = new Map<string, string>();
	for (const step of old.file.steps) {
		const at = old.file.viewed[step.id];
		if (at === undefined) continue;
		for (const line of step.ranges.flatMap(linesOf))
			lines.set(lineKey(line), at);
		for (const { path } of step.files) files.set(path, at);
	}
	const isSame = (path: string) => {
		const file = diff.find((each) => filePath(each) === path);
		return (
			file !== undefined &&
			!touches(changes.head, file.newPath ?? path) &&
			!(file.oldPath && touches(changes.base, file.oldPath))
		);
	};
	return Object.fromEntries(
		steps.flatMap((step): [string, string][] => {
			const marks = [
				...step.ranges.flatMap(linesOf).map((line) => {
					const before = lineBefore(
						line.side === "new" ? changes.head : changes.base,
						line,
					);
					return before ? lines.get(lineKey(before)) : undefined;
				}),
				...step.files.map(({ path }) =>
					isSame(path) ? files.get(path) : undefined,
				),
			];
			const known = marks.filter((at) => at !== undefined).sort();
			const last = known.at(-1);
			return last !== undefined && known.length === marks.length
				? [[step.id, last]]
				: [];
		}),
	);
}
