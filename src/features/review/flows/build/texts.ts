import { z } from "zod";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { renderMergeRequestInput } from "../../importance";
import { type SummaryParts, SummaryPartsSchema } from "../../summary-texts";
import type { FlowStep } from "../schema";
import { stepFiles } from "../step-lines";
import { type Ask, type BuildSource, clip, text } from "./ask";
import { renderStep } from "./input";
import { TEXTS_RULES } from "./rules";

const MAX_TITLE = 80;

const TextsSchema = z.object({
	steps: z.array(SummaryPartsSchema.extend({ key: z.string(), title: text })),
});

export interface StepTexts {
	title: string;
	texts: SummaryParts;
}

/** Reads a file as it was before the PR. Null when it was not there. */
export type ReadBase = (path: string) => Promise<string | null>;

/** The texts of a few steps, by the ID of the step. */
export async function askTexts(
	ask: Ask,
	{ diff, pullRequest }: BuildSource,
	steps: readonly FlowStep[],
	readBase: ReadBase,
	number: number,
): Promise<Map<string, StepTexts>> {
	const ids = steps.map(({ id }) => id);
	const output = await ask({
		name: `texts-${number}`,
		kind: "texts",
		rules: TEXTS_RULES,
		input: renderMergeRequestInput(
			pullRequest,
			steps.map((step) => renderStep(step, diff)),
		),
		task: "Read the message above, and write the texts of all its steps.",
		schema: TextsSchema,
		findProblems: ({ steps: written }) => textProblems(written, ids),
	});
	const written = new Map(output?.steps.map((step) => [step.key, step]));
	const texts = await Promise.all(
		steps.map(async (step): Promise<[string, StepTexts][]> => {
			const own = written.get(step.id);
			if (!own) return [];
			const { title, why, beforeAfter, notObvious } = own;
			const newWords = await newWordsOf(step, diff, readBase);
			const isAboutNewCode = (before: string) =>
				wordsOf(before).some((word) => newWords.has(word));
			return [
				[
					step.id,
					{
						title: clip(title, MAX_TITLE),
						texts: {
							why,
							beforeAfter: beforeAfter?.map(({ before, after }) =>
								before && !isAboutNewCode(before)
									? { before, after }
									: { after },
							),
							notObvious,
						},
					},
				],
			];
		}),
	);
	return new Map(texts.flat());
}

/** Parts of a name count too: `isHidden` has "hidden". */
const wordsOf = (value: string) =>
	(
		value
			.replace(/([a-z\d])([A-Z])/g, "$1 $2")
			.toLowerCase()
			.match(/[a-z]{5,}/g) ?? []
	).map((word) => word.replace(/s$/, ""));

/**
 * Words that the step adds to its files. The old code did nothing with them, so a
 * "Before" that has one is wrong, or says only that something was not there.
 */
async function newWordsOf(
	step: FlowStep,
	diff: readonly ParsedFileDiff[],
	readBase: ReadBase,
): Promise<Set<string>> {
	const files = stepFiles(step, diff);
	const added = files.flatMap(({ parts }) =>
		parts.flatMap(({ lines }) =>
			lines.filter(({ kind }) => kind === "add").map((line) => line.text),
		),
	);
	const old = await Promise.all(
		files.map(({ file: { oldPath } }) => (oldPath ? readBase(oldPath) : null)),
	);
	const known = new Set(old.flatMap((code) => wordsOf(code ?? "")));
	return new Set(added.flatMap(wordsOf).filter((word) => !known.has(word)));
}

function textProblems(
	steps: readonly { key: string; title: string }[],
	ids: readonly string[],
): string[] {
	const written = steps.map(({ key }) => key);
	return [
		...ids
			.filter((id) => !written.includes(id))
			.map((id) => `${id} has no texts.`),
		...written
			.filter((key, index) => written.indexOf(key) !== index)
			.map((key) => `${key} is there two times.`),
		...written
			.filter((key) => !ids.includes(key))
			.map((key) => `${key} is not in the message.`),
		...steps
			.filter(({ title }) => title.length > MAX_TITLE)
			.map(
				({ key }) =>
					`The title of ${key} has more than ${MAX_TITLE} characters.`,
			),
	];
}
