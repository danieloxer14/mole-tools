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
 * its steps are. Only files of the changed steps change, so a mark that the user set in
 * Code stays.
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
	const changed = pathsOf(({ id }) => changedSteps.includes(id));
	const left = pathsOf(({ id }) => viewed[id] === undefined);
	return [
		...viewedFiles.filter((path) => !changed.has(path)),
		...[...changed].filter((path) => !left.has(path)),
	];
}
