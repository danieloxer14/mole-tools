import { z } from "zod";
import { renderMergeRequestInput } from "../../importance";
import {
	type AiLink,
	type CodeLink,
	type CodePlace,
	CodePlaceSchema,
	type FlowStep,
	isTestStep,
} from "../schema";
import { hasLine } from "../step-lines";
import type { Ask, BuildSource } from "./ask";
import { renderStep, stepBatches } from "./input";
import { TESTS_RULES } from "./rules";

const TestsSchema = z.object({
	tests: z.array(
		z.object({
			key: z.string(),
			line: CodePlaceSchema.nullable(),
			/** Another line that is as likely. */
			or: CodePlaceSchema.nullish(),
		}),
	),
});

export interface TestWork {
	/** The steps that a test can check. */
	product: readonly FlowStep[];
	/** The tests that do not call changed code, a few for each question. */
	batches: readonly (readonly FlowStep[])[];
}

/** What to ask about tests. No batches when there is nothing to ask. */
export function testWork(
	{ diff }: BuildSource,
	steps: readonly FlowStep[],
	links: readonly CodeLink[],
): TestWork {
	const known = new Set(
		links.filter(({ kind }) => kind === "tests").map(({ from }) => from),
	);
	const own = steps.filter(({ source }) => source !== "rest");
	const product = own.filter((step) => !isTestStep(step));
	const open = own.filter((step) => isTestStep(step) && !known.has(step.id));
	return {
		product,
		batches: product.length > 0 ? stepBatches(open, diff) : [],
	};
}

/**
 * The code that each test of a batch checks. The agent names the line, and the step is the
 * one that has it. Two calls answer apart from each other, and only a step that both of them
 * give is used: when they differ, the code does not make it clear.
 */
export async function askTestLinks(
	ask: Ask,
	source: BuildSource,
	{ product, batches }: TestWork,
	index: number,
	onAnswer: () => void,
): Promise<AiLink[]> {
	const tests = batches[index] ?? [];
	const answers = await Promise.all(
		["tests", "tests-again"].map(async (name) => {
			const answer = await askOnce(
				ask,
				source,
				product,
				tests,
				`${name}-${index + 1}`,
			);
			onAnswer();
			return answer;
		}),
	);
	const [first, second] = answers;
	return tests.flatMap(({ id }): AiLink[] => {
		const [one, other] = [first?.get(id), second?.get(id)];
		if (!one || !other || one.to !== other.to) return [];
		const isSameLine =
			one.line.path === other.line.path && one.line.line === other.line.line;
		return [
			{
				from: id,
				to: one.to,
				kind: "tests",
				source: "ai",
				line: isSameLine ? one.line : null,
			},
		];
	});
}

async function askOnce(
	ask: Ask,
	{ diff, pullRequest }: BuildSource,
	product: readonly FlowStep[],
	tests: readonly FlowStep[],
	name: string,
): Promise<Map<string, { to: string; line: CodePlace }>> {
	const stepAt = ({ path, line }: CodePlace) =>
		product.find((step) => hasLine(step, { path, side: "new", line }))?.id;
	const output = await ask({
		name,
		kind: "tests",
		rules: TESTS_RULES,
		input: renderMergeRequestInput(pullRequest, [
			"# PRODUCT CODE",
			...product.map((step) => renderStep(step, diff)),
			"# TEST STEPS",
			...tests.map((step) => renderStep(step, diff)),
		]),
		task: "Read the message above, and find the tested line of each test step.",
		schema: TestsSchema,
		findProblems: ({ tests: written }) => [
			...tests
				.filter(({ id }) => !written.some(({ key }) => key === id))
				.map(({ id }) => `${id} is missing.`),
			...written.flatMap(({ key, line, or }) =>
				[line, or]
					.filter((place) => place != null)
					.filter((place) => !stepAt(place))
					.map(
						({ path, line }) =>
							`${key}: ${path}:${line} is not a "+" line of the product code. Give the exact line, or null.`,
					),
			),
		],
	});
	return new Map(
		(output?.tests ?? []).flatMap(({ key, line, or }) => {
			const to = line && stepAt(line);
			// Two lines that are as likely are a guess.
			return to && (!or || stepAt(or) === to) ? [[key, { to, line }]] : [];
		}),
	);
}
