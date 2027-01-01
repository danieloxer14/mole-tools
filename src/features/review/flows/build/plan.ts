import { z } from "zod";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { CodePlaceSchema, isTestPath } from "../schema";
import { filePath } from "../step-lines";
import { type Ask, type BuildSource, text } from "./ask";
import {
	LARGE_PR_LINES,
	MAX_FLOW_NAME,
	MAX_FLOWS,
	MAX_FLOWS_LARGE_PR,
	MAX_STOPS,
} from "./limits";
import { fileCode, isLarge, renderMessage } from "./message";
import { planRules } from "./rules";

export const PlannedFlowSchema = z.object({
	name: text,
	start: CodePlaceSchema,
	places: z.array(CodePlaceSchema),
	result: text,
});
export type PlannedFlow = z.infer<typeof PlannedFlowSchema>;
/** One thing that the PR changes, and the flow that must show it. */
const BehaviourSchema = z.object({ what: text, flow: z.string().nullable() });
export type Behaviour = z.infer<typeof BehaviourSchema>;

const PlanSchema = z.object({
	flows: z.array(PlannedFlowSchema),
	behaviours: z.array(BehaviourSchema),
});
export type Plan = z.infer<typeof PlanSchema>;

const TEST_TITLE = /\b(?:it|test)(?:\.\w+)*\(\s*(['"`])(.+?)\1/;

const testTitles = (files: readonly ParsedFileDiff[]) =>
	files.flatMap(({ hunks }) =>
		hunks.flatMap(({ lines }) =>
			lines.flatMap(({ kind, text }) => {
				const title = kind === "add" ? TEST_TITLE.exec(text)?.[2] : undefined;
				return title ? [`- ${title}`] : [];
			}),
		),
	);

const isTest = (file: ParsedFileDiff) => isTestPath(filePath(file));
const withText = (diff: readonly ParsedFileDiff[]) =>
	diff.filter(({ hunks }) => hunks.length > 0);
/** The changed files that are not tests. */
export const productFiles = (diff: readonly ParsedFileDiff[]) =>
	withText(diff).filter((file) => !isTest(file));

/** How many flows the PR can have. A file that no agent reads does not make it large. */
export function flowLimit(diff: readonly ParsedFileDiff[]): number {
	const lines = productFiles(diff)
		.filter((file) => !isLarge(file))
		.reduce(
			(sum, { insertions, deletions }) => sum + insertions + deletions,
			0,
		);
	return lines < LARGE_PR_LINES ? MAX_FLOWS : MAX_FLOWS_LARGE_PR;
}

/** Chooses the flows from the diff. It needs no steps, so it can run beside them. */
export async function planFlows(
	ask: Ask,
	{ diff, pullRequest }: BuildSource,
): Promise<Plan> {
	const product = productFiles(diff);
	if (product.length === 0) return { flows: [], behaviours: [] };
	const maxFlows = flowLimit(diff);
	const output = await ask({
		name: "plan",
		kind: "plan",
		isUrgent: true,
		rules: planRules(maxFlows),
		input: renderMessage(pullRequest, [
			...product.map((file) => fileCode(file)),
			[
				"# What the tests check",
				...testTitles(withText(diff).filter(isTest)),
			].join("\n"),
		]),
		task: "Read the message above, and choose the flows.",
		schema: PlanSchema,
		findProblems: (plan) => planProblems(plan, product, maxFlows),
	});
	const { flows = [], behaviours = [] } = output ?? {};
	return { flows: flows.slice(0, maxFlows), behaviours };
}

function planProblems(
	{ flows, behaviours }: Plan,
	product: readonly ParsedFileDiff[],
	maxFlows: number,
): string[] {
	const names = new Set(flows.map(({ name }) => name));
	return [
		...behaviours
			.filter(({ flow }) => flow !== null && !names.has(flow))
			.map(({ what, flow }) => `"${what}": there is no flow "${flow}".`),
		...flowProblems(flows, product),
		...(flows.length > maxFlows
			? [`There are ${flows.length} flows. The most is ${maxFlows}.`]
			: []),
	];
}

/** What is wrong with the flows that the agent wants. */
export function flowProblems(
	flows: readonly PlannedFlow[],
	product: readonly ParsedFileDiff[],
): string[] {
	const paths = new Set(product.map(({ newPath }) => newPath));
	return [
		...flows
			.filter(({ name }) => name.length > MAX_FLOW_NAME)
			.map(
				({ name }) =>
					`The name "${name}" has ${name.length} characters. The most is ${MAX_FLOW_NAME}. Write a shorter name that is complete.`,
			),
		...flows
			.filter(({ name }) => /(…|\.\.\.)$/.test(name))
			.map(({ name }) => `The name "${name}" is cut. Write a complete name.`),
		...flows
			.filter(({ places }) => places.length > MAX_STOPS)
			.map(
				({ name, places }) =>
					`The flow "${name}" has ${places.length} places. The most is ${MAX_STOPS}.`,
			),
		...flows.flatMap(({ name, start, places }) =>
			[start, ...places]
				.filter(({ path }) => !paths.has(path))
				.map(
					({ path }) =>
						`The flow "${name}" has ${path}, which is not a changed file of the product code.`,
				),
		),
	];
}
