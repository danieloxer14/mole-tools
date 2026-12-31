import { z } from "zod";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { renderMergeRequestInput } from "../../importance";
import { type ProposedStep, toRanges, toSteps } from "../coverage";
import { changedLines, filePath, lineKey, linesOf } from "../step-lines";
import { type Ask, type BuildSource, clip, text } from "./ask";
import { renderCode, renderRange } from "./input";
import { STEPS_RULES } from "./rules";

const MAX_TITLE = 80;

const StepsSchema = z.object({
	steps: z
		.array(
			z.object({
				title: text,
				ranges: z
					.array(
						z.object({
							path: z.string().min(1),
							side: z.enum(["new", "old"]),
							startLine: z.number().int().positive(),
							endLine: z.number().int().positive(),
						}),
					)
					.min(1),
			}),
		)
		.min(1),
});
type WrittenStep = z.infer<typeof StepsSchema>["steps"][number];

/** The steps of one batch of files. Null when the agent gave none. */
export async function askSteps(
	ask: Ask,
	{ pullRequest }: BuildSource,
	files: readonly ParsedFileDiff[],
	number: number,
): Promise<ProposedStep[] | null> {
	const output = await ask({
		name: `steps-${number}`,
		kind: "steps",
		isUrgent: true,
		rules: STEPS_RULES,
		input: renderMergeRequestInput(
			pullRequest,
			files.map((file) => renderCode(file)),
		),
		task: "Read the message above, and write the steps for all its changed lines.",
		schema: StepsSchema,
		findProblems: ({ steps }) => stepProblems(steps, files),
	});
	return (
		output?.steps.map(({ title, ranges }) => ({
			source: "agent",
			title: clip(title, MAX_TITLE),
			ranges,
		})) ?? null
	);
}

/** One step for each file, without AI. */
export function plainSteps(files: readonly ParsedFileDiff[]): ProposedStep[] {
	return files.map((file) => ({
		source: "app",
		title: clip(
			`Changes in ${filePath(file).split("/").at(-1) ?? ""}`,
			MAX_TITLE,
		),
		ranges: toRanges([...changedLines([file]).values()]),
	}));
}

/** What `toSteps` would drop, or put in "Other changes". */
function stepProblems(
	steps: readonly WrittenStep[],
	files: readonly ParsedFileDiff[],
): string[] {
	const changed = changedLines(files);
	const owned = new Set<string>();
	const problems: string[] = [];
	for (const { title, ranges } of steps) {
		const own: string[] = [];
		for (const range of ranges) {
			const keys = linesOf(range)
				.map(lineKey)
				.filter((key) => changed.has(key));
			if (keys.length === 0)
				problems.push(
					`"${title}": there is no changed line in ${renderRange(range)}. Check the path, the side and the numbers.`,
				);
			own.push(...keys);
		}
		if (own.length > 0 && own.every((key) => owned.has(key)))
			problems.push(`"${title}": earlier steps already have all its lines.`);
		for (const key of own) owned.add(key);
	}
	const rest = toSteps(
		steps.map((step) => ({ ...step, source: "agent" })),
		files,
		() => false,
	).find(({ source }) => source === "rest");
	return [
		...problems,
		...(rest?.ranges ?? []).map(
			(range) => `No step has ${renderRange(range)}.`,
		),
	];
}
