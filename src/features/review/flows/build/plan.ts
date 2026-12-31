import { z } from "zod";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { renderMergeRequestInput } from "../../importance";
import { CodePlaceSchema, isTestPath } from "../schema";
import { filePath } from "../step-lines";
import { type Ask, type BuildSource, clip, text } from "./ask";
import { renderCode } from "./input";
import { PLAN_RULES } from "./rules";

const MAX_FLOWS = 8;
/** A longer flow has stops that only pass something on. */
export const MAX_STOPS = 10;

const PlanSchema = z.object({
	flows: z.array(
		z.object({
			name: text,
			start: CodePlaceSchema,
			places: z.array(CodePlaceSchema),
			result: text,
		}),
	),
	behaviours: z.array(z.object({ what: text, flow: z.string().nullable() })),
});
type Plan = z.infer<typeof PlanSchema>;
export type PlannedFlow = Plan["flows"][number];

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

/** Chooses the flows from the diff. It needs no steps, so it can run beside them. */
export async function planFlows(
	ask: Ask,
	{ diff, pullRequest }: BuildSource,
): Promise<PlannedFlow[]> {
	const files = diff.filter(({ hunks }) => hunks.length > 0);
	const isTest = (file: ParsedFileDiff) => isTestPath(filePath(file));
	const product = files.filter((file) => !isTest(file));
	if (product.length === 0) return [];
	const output = await ask({
		name: "plan",
		kind: "plan",
		isUrgent: true,
		rules: PLAN_RULES,
		input: renderMergeRequestInput(pullRequest, [
			...product.map((file) => renderCode(file)),
			["# What the tests check", ...testTitles(files.filter(isTest))].join(
				"\n",
			),
		]),
		task: "Read the message above, and choose the flows.",
		schema: PlanSchema,
		findProblems: (plan) => planProblems(plan, product),
	});
	return (output?.flows ?? [])
		.slice(0, MAX_FLOWS)
		.map((flow) => ({ ...flow, name: clip(flow.name, 40) }));
}

function planProblems(
	{ flows, behaviours }: Plan,
	product: readonly ParsedFileDiff[],
): string[] {
	const names = new Set(flows.map(({ name }) => name));
	const paths = new Set(product.map(({ newPath }) => newPath));
	return [
		...behaviours
			.filter(({ flow }) => flow !== null && !names.has(flow))
			.map(({ what, flow }) => `"${what}": there is no flow "${flow}".`),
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
		...(flows.length > MAX_FLOWS
			? [`There are ${flows.length} flows. The most is ${MAX_FLOWS}.`]
			: []),
	];
}
