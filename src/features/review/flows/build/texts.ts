import { z } from "zod";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { renderMergeRequestInput } from "../../importance";
import { type SummaryParts, SummaryPartsSchema } from "../../summary-texts";
import { CodePlaceSchema, type FlowStep } from "../schema";
import { filePath, hasLine, stepFiles } from "../step-lines";
import { type Ask, type BuildSource, clip, text } from "./ask";
import { renderStep } from "./input";
import { TEXTS_RULES } from "./rules";

const MAX_TITLE = 80;

const TextsSchema = z.object({
	steps: z.array(
		SummaryPartsSchema.extend({
			key: z.string(),
			title: text,
			/** A line of the step that the title is about. */
			line: CodePlaceSchema.extend({ side: z.enum(["new", "old"]) })
				.nullish()
				.catch(null),
		}),
	),
});
type WrittenTexts = z.infer<typeof TextsSchema>["steps"][number];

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
		findProblems: ({ steps: written }) => textProblems(written, steps, diff),
	});
	// Texts with a line of another step are probably about that step.
	const written = new Map(
		output?.steps
			.filter((texts) =>
				steps.some(
					(step) => step.id === texts.key && isAbout(texts, step, diff),
				),
			)
			.map((texts) => [texts.key, texts]),
	);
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

/** A deleted line of a renamed file has the old path, but the message has the new one. */
function isAbout(
	{ line: place }: WrittenTexts,
	step: FlowStep,
	diff: readonly ParsedFileDiff[],
): boolean {
	if (!place) return false;
	const file = diff.find((each) => filePath(each) === place.path);
	const path = (place.side === "old" && file?.oldPath) || place.path;
	return hasLine(step, { ...place, path });
}

function textProblems(
	written: readonly WrittenTexts[],
	steps: readonly FlowStep[],
	diff: readonly ParsedFileDiff[],
): string[] {
	const ids = steps.map(({ id }) => id);
	const keys = written.map(({ key }) => key);
	return [
		...ids
			.filter((id) => !keys.includes(id))
			.map((id) => `${id} has no texts.`),
		...keys
			.filter((key, index) => keys.indexOf(key) !== index)
			.map((key) => `${key} is there two times.`),
		...keys
			.filter((key) => !ids.includes(key))
			.map((key) => `${key} is not in the message.`),
		...written.flatMap((texts) => {
			const { key, line } = texts;
			const step = steps.find(({ id }) => id === key);
			if (!step || isAbout(texts, step, diff)) return [];
			if (!line)
				return [`${key} has no "line". Give a changed line of ${key}.`];
			const owner = steps.find((each) => isAbout(texts, each, diff));
			return [
				`${key}: ${line.path}, ${line.side} line ${line.line} is not a changed line of ${key}.${owner ? ` It is a line of ${owner.id}. Are these the texts of ${owner.id}?` : ""} Read ${key} again, and write its own texts.`,
			];
		}),
		...written
			.filter(({ title }) => title.length > MAX_TITLE)
			.map(
				({ key }) =>
					`The title of ${key} has more than ${MAX_TITLE} characters.`,
			),
	];
}
