import { z } from "zod";
import {
	type CodePlace,
	CodePlaceSchema,
	type Flow,
	type FlowStep,
	type LeftOutFlow,
} from "../schema";
import { type Ask, type BuildSource, text } from "./ask";
import { renderRange } from "./input";
import { fileCode, hasShownLine, renderMessage } from "./message";
import {
	type Behaviour,
	flowProblems,
	type PlannedFlow,
	PlannedFlowSchema,
	productFiles,
} from "./plan";
import { CHECK_RULES } from "./rules";

const CheckSchema = z.object({
	behaviours: z.array(
		z.object({
			number: z.number().int(),
			/** The flow and the stop that show it. Null when no flow does. */
			flow: z.number().int().nullish(),
			stop: z.number().int().nullish(),
			/** The line of the stop that does it. */
			line: CodePlaceSchema.nullish(),
		}),
	),
	/** New flows for what no flow shows. */
	flows: z.array(
		PlannedFlowSchema.extend({ behaviours: z.array(z.number().int()) }),
	),
});
type Checked = z.infer<typeof CheckSchema>;

export interface CheckInput {
	behaviours: readonly Behaviour[];
	flows: readonly Flow[];
	steps: readonly FlowStep[];
	diff: BuildSource["diff"];
}

/** What no flow shows. */
export interface Missing {
	flows: (PlannedFlow & { behaviours: string[] })[];
	/** These get no flow. */
	leftOut: LeftOutFlow[];
}

/**
 * Looks for each behaviour in the flows that are made. The plan chose a flow for each one
 * before anyone followed the code, so a flow often does not have what it was made for. An
 * answer counts only with a line of the stop. Null when the agent gave no answer.
 */
export async function askMissing(
	ask: Ask,
	{ pullRequest }: BuildSource,
	input: CheckInput,
): Promise<Missing | null> {
	const { behaviours, flows, steps, diff } = input;
	const product = productFiles(diff);
	const output = await ask({
		name: "check",
		kind: "check",
		isUrgent: true,
		rules: CHECK_RULES,
		input: renderMessage(pullRequest, [
			[
				"# The behaviours",
				...behaviours.map(
					({ what, flow }, index) =>
						`${index + 1}. ${text.parse(what)} (${flow === null ? "planned in no flow" : `planned in "${flow}"`})`,
				),
			].join("\n"),
			...flows.map((flow, index) => renderFlow(flow, index + 1, steps)),
			"# The changed product code",
			...product.map((file) => fileCode(file)),
		]),
		task: "Read the message above, and find each behaviour in the flows.",
		schema: CheckSchema,
		findProblems: (checked) => [
			...checkProblems(checked, input),
			...flowProblems(checked.flows, product),
			...checked.flows
				.filter(({ name }) => flows.some((flow) => flow.name === name))
				.map(
					({ name }) =>
						`There is already a flow "${name}". Write another name.`,
				),
		],
	});
	if (!output) return null;
	const whatIs = (number: number) => behaviours[number - 1]?.what ?? [];
	const shown = new Set(
		output.behaviours
			.filter((each) => isShown(each, input))
			.map(({ number }) => number),
	);
	const saidShown = new Set(
		output.behaviours
			.filter(({ flow }) => flow != null)
			.map(({ number }) => number),
	);
	const planned = output.flows
		.map((flow) => ({
			...flow,
			behaviours: flow.behaviours.filter((number) => !shown.has(number)),
		}))
		.filter((flow) => flow.behaviours.length > 0);
	const hasFlow = new Set(planned.flatMap((flow) => flow.behaviours));
	return {
		flows: planned.map((flow) => ({
			...flow,
			behaviours: flow.behaviours.flatMap(whatIs),
		})),
		leftOut: behaviours.flatMap(({ what }, index): LeftOutFlow[] => {
			const number = index + 1;
			if (shown.has(number) || hasFlow.has(number)) return [];
			const reason = saidShown.has(number) ? "not-found" : "one-step";
			return [{ name: what, reason }];
		}),
	};
}

function renderFlow(
	{ name, stops }: Flow,
	number: number,
	steps: readonly FlowStep[],
): string {
	return [
		`# Flow ${number}: ${name}`,
		...stops.map(({ step: id, note }, index) => {
			const step = steps.find((each) => each.id === id);
			const ranges = (step?.ranges ?? []).map(renderRange).join("; ");
			return `${index + 1}. "${note}" Step: ${step?.title ?? id} (${ranges})`;
		}),
	].join("\n");
}

type Found = Checked["behaviours"][number];

function stepOf(
	{ flow, stop }: Found,
	{ flows, steps }: CheckInput,
): FlowStep | undefined {
	const id = flows[(flow ?? 0) - 1]?.stops[(stop ?? 0) - 1]?.step;
	return steps.find((step) => step.id === id);
}

function isShown(found: Found, input: CheckInput): boolean {
	const step = stepOf(found, input);
	const { line } = found;
	if (!step || !line) return false;
	return (["new", "old"] as const).some((side) =>
		hasShownLine(step, { ...line, side }, input.diff),
	);
}

const placeText = ({ path, line }: CodePlace) => `${path}:${line}`;

function checkProblems(
	{ behaviours: found, flows: made }: Checked,
	input: CheckInput,
): string[] {
	const numbers = input.behaviours.map((_, index) => index + 1);
	const withFlow = new Set(made.flatMap(({ behaviours }) => behaviours));
	return [
		...numbers
			.filter((number) => !found.some((each) => each.number === number))
			.map((number) => `Behaviour ${number} is missing.`),
		...found.flatMap((each) => {
			const { number, flow, stop, line } = each;
			if (flow == null) return [];
			if (!stepOf(each, input))
				return [
					`Behaviour ${number}: there is no stop ${stop} in flow ${flow}.`,
				];
			if (!isShown(each, input))
				return [
					`Behaviour ${number}: ${line ? placeText(line) : "no line"} is not a line of the step at stop ${stop} of flow ${flow}. Give the line of this stop that does it. When this stop has no such line, the flow does not show the behaviour.`,
				];
			return withFlow.has(number)
				? [
						`Behaviour ${number} is in flow ${flow}, and also in a new flow. Decide.`,
					]
				: [];
		}),
		...[...withFlow]
			.filter((number) => !numbers.includes(number))
			.map((number) => `There is no behaviour ${number}.`),
	];
}
