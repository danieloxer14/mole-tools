import type { ParsedFileDiff } from "../../../shared/diff-parse";
import type { FlowStep, FlowsContent } from "./schema";
import { filePath } from "./step-lines";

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
