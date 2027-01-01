import { z } from "zod";
import { renderMergeRequestInput } from "../../importance";
import { areJoined } from "../links";
import type { RunsBefore } from "../run-order";
import {
	type CodeLink,
	type CodePlace,
	CodePlaceSchema,
	type FlowStep,
	type FlowStop,
} from "../schema";
import { hasLine } from "../step-lines";
import { type Ask, type BuildSource, clip, text } from "./ask";
import { renderLinks, renderStep, renderStepList } from "./input";
import { MAX_STOPS } from "./limits";
import type { PlannedFlow } from "./plan";
import { GAP_RULES, TRACE_RULES } from "./rules";

const MAX_NOTE = 100;

const TraceSchema = z.object({
	stops: z.array(
		z.object({
			step: z.string(),
			note: text,
			/** Where the thing in the note happens. */
			at: CodePlaceSchema,
			/** The line that takes the program to the next stop. */
			next: CodePlaceSchema.nullish(),
		}),
	),
});
export type TracedStop = z.infer<typeof TraceSchema>["stops"][number];

const GapSchema = z.object({
	chain: z
		.array(
			z.object({
				step: z.string(),
				note: text.nullish(),
				line: CodePlaceSchema.nullish(),
			}),
		)
		.max(4),
});
type Chain = z.infer<typeof GapSchema>["chain"];

/** What the calls about flows know. */
export interface TraceContext {
	ask: Ask;
	source: BuildSource;
	/** The steps that can be a stop. */
	steps: readonly FlowStep[];
	links: readonly CodeLink[];
	runsBefore: RunsBefore;
}

/**
 * Follows a planned flow through the code, and then asks once more about each arrow with
 * no line. An arrow that still has none stays a gap. With no answer there are no stops.
 */
export async function traceFlow(
	context: TraceContext,
	plan: PlannedFlow,
	number: number,
): Promise<FlowStop[]> {
	const stops = await followFlow(context, plan, number);
	const parts = await Promise.all(
		stops.map(async (stop, index) => {
			const own = { step: stop.step, note: stop.note, way: null };
			const before = stops[index - 1];
			if (!before) return [own];
			const way = wayOf(context, before.step, stop.step, before.next);
			if (way) return [{ ...own, way }];
			if (areJoined(context.links, before.step, stop.step)) return [own];
			return (
				(await askGap(
					context,
					plan,
					before,
					stop,
					// Two flows, and two places in one flow, can have the same gap.
					`gap-${number}-${index}`,
				)) ?? [own]
			);
		}),
	);
	return parts
		.flat()
		.map((stop) => ({ ...stop, note: clip(stop.note, MAX_NOTE) }));
}

const stepById = ({ steps }: Pick<TraceContext, "steps">, id: string) =>
	steps.find((step) => step.id === id);

/** The message also has the steps that a call joins with the planned ones. */
function nearSteps(
	{ steps, links }: TraceContext,
	planned: readonly string[],
): FlowStep[] {
	const near = new Set(planned);
	for (const { from, to, kind } of links) {
		if (kind === "uses") continue;
		if (planned.includes(from)) near.add(to);
		if (planned.includes(to)) near.add(from);
	}
	return steps.filter(({ id }) => near.has(id));
}

async function followFlow(
	context: TraceContext,
	{ name, start, places, result }: PlannedFlow,
	number: number,
): Promise<TracedStop[]> {
	const { ask, source, steps, links } = context;
	const stepAt = (place: CodePlace) =>
		(
			steps.find((step) => hasLine(step, { ...place, side: "new" })) ??
			steps.find((step) => isNear(step, place))
		)?.id ?? [];
	const first = [stepAt(start)].flat();
	const planned = [...new Set(places.flatMap(stepAt))];
	const output = await ask({
		name: `flow-${number}`,
		kind: "flow",
		isUrgent: true,
		rules: TRACE_RULES,
		input: renderMergeRequestInput(source.pullRequest, [
			`# The flow\n\nName: ${name}\nStart: ${start.path}:${start.line} ${first.join("")}\nResult: ${result}\nSteps that are probably in it: ${planned.join(", ")}`,
			...nearSteps(context, [...first, ...planned]).map((step) =>
				renderStep(step, source.diff),
			),
			renderStepList(steps),
			renderLinks(links, steps),
		]),
		task: "Read the message above, and follow the flow through the code.",
		schema: TraceSchema,
		findProblems: ({ stops }) => traceProblems(stops, context),
	});
	const known = (output?.stops ?? []).filter(({ step }) =>
		stepById(context, step),
	);
	// Two stops of one step are one stop, which leaves where the second one did.
	return known
		.flatMap((stop, index) => {
			if (known[index - 1]?.step === stop.step) return [];
			const end = known.findIndex(
				({ step }, at) => at > index && step !== stop.step,
			);
			return [{ ...stop, next: known.at(end === -1 ? -1 : end - 1)?.next }];
		})
		.slice(0, MAX_STOPS);
}

/** A step can need another one on an unchanged line between its own lines. */
export function isNear(
	{ ranges }: Pick<FlowStep, "ranges">,
	{ path, line }: CodePlace,
): boolean {
	const own = ranges.filter((range) => range.path === path);
	return (
		own.some(({ startLine }) => startLine - 3 <= line) &&
		own.some(({ endLine }) => line <= endLine + 3)
	);
}

/** A line near a step is not of this step when another step has it. */
export function isLineOf(
	{ steps }: Pick<TraceContext, "steps">,
	step: FlowStep,
	{ path, line }: CodePlace,
): boolean {
	const isNew = (each: FlowStep) => hasLine(each, { path, side: "new", line });
	return (
		isNew(step) ||
		hasLine(step, { path, side: "old", line }) ||
		(!steps.some(isNew) && isNear(step, { path, line }))
	);
}

export function traceProblems(
	stops: readonly TracedStop[],
	context: Pick<TraceContext, "steps" | "runsBefore">,
): string[] {
	const problems: string[] = [];
	if (stops.length === 0) problems.push("There are no stops.");
	if (stops.length > MAX_STOPS)
		problems.push(
			`There are ${stops.length} stops. The most is ${MAX_STOPS}. Take out the ones that only pass something on, and join two that say nearly the same.`,
		);
	for (const [index, { step: id, at }] of stops.entries()) {
		const name = `Stop ${index + 1} (${id})`;
		const step = stepById(context, id);
		const after = stops[index + 1];
		if (!step) {
			problems.push(`${name} is not a step of the message.`);
			continue;
		}
		if (!isLineOf(context, step, at))
			problems.push(
				`${name}: "at" ${at.path}:${at.line} is not a line of ${id}.`,
			);
		if (after && after.step !== id)
			problems.push(...orderProblems(stops, index, context.runsBefore));
	}
	return problems;
}

/** In one function, what a stop says must run before the line that goes on. */
function orderProblems(
	stops: readonly TracedStop[],
	index: number,
	runsBefore: RunsBefore,
): string[] {
	const stop = stops[index];
	const next = stop?.next;
	if (!stop || !next) return [];
	const problems: string[] = [];
	if (runsBefore(stop.at, next) === false)
		problems.push(
			`Stop ${index + 1} (${stop.step}) says what happens at line ${stop.at.line}, but the flow leaves this step at line ${next.line}, which runs earlier. Say here what happens until line ${next.line}, and add a stop for line ${stop.at.line} at its place, after the program comes back.`,
		);
	const back = stops.slice(index + 1).find(({ step }) => step === stop.step);
	if (back && runsBefore(next, back.at) === false)
		problems.push(
			`The flow comes back to ${stop.step} at line ${back.at.line}, but that line runs before line ${next.line}, where the flow left it. Correct the order.`,
		);
	return problems;
}

/** The line of an arrow. Null when it is in neither step. */
function wayOf(
	context: TraceContext,
	from: string,
	to: string,
	way: CodePlace | null | undefined,
): CodePlace | null {
	if (!way) return null;
	const isIn = (id: string) => {
		const step = stepById(context, id);
		return step !== undefined && isLineOf(context, step, way);
	};
	return isIn(from) || isIn(to) ? way : null;
}

/** The stops from one step to the next one. Null when the agent finds no way. */
async function askGap(
	context: TraceContext,
	{ name }: PlannedFlow,
	before: TracedStop,
	stop: TracedStop,
	question: string,
): Promise<FlowStop[] | null> {
	const { ask, source, steps, links } = context;
	const ends = [before.step, stop.step].flatMap(
		(id) => stepById(context, id) ?? [],
	);
	const answer = await ask({
		name: question,
		kind: "gap",
		isUrgent: true,
		rules: GAP_RULES,
		input: renderMergeRequestInput(source.pullRequest, [
			`# The missing link\n\nFlow: ${name}\nFrom: ${before.step}, "${before.note}"\nTo: ${stop.step}, "${stop.note}"`,
			...ends.map((step) => renderStep(step, source.diff)),
			renderStepList(steps),
			renderLinks(links, steps),
		]),
		task: "Read the message above, and find how the program gets from the first step to the second one.",
		schema: GapSchema,
		findProblems: ({ chain }) =>
			chain.length > 0 &&
			chainWays(context, before.step, stop.step, chain) === null
				? [
						`The chain does not lead from ${before.step} to ${stop.step}. Each line must be in its step, or in the step that it goes to. Write an empty chain when there is no such way.`,
					]
				: [],
	});
	const chain = withoutEnd(answer?.chain ?? [], stop.step);
	const ways = chainWays(context, before.step, stop.step, chain);
	if (!ways) return null;
	const between = chain.slice(1).map(({ step, note }) => ({
		step,
		note: note ?? stepById(context, step)?.title ?? step,
	}));
	return [...between, { step: stop.step, note: stop.note }].map(
		(each, index) => ({ ...each, way: ways[index] ?? null }),
	);
}

/** The agent sometimes adds the last step, which leads to nothing. */
const withoutEnd = (chain: Chain, end: string): Chain =>
	chain.at(-1)?.step === end ? chain.slice(0, -1) : chain;

/** The lines of a chain. Null when it is empty, or when one of them shows no way. */
function chainWays(
	context: TraceContext,
	from: string,
	to: string,
	given: Chain,
): CodePlace[] | null {
	const chain = withoutEnd(given, to);
	if (chain[0]?.step !== from) return null;
	// Only these steps can be a stop.
	const isStop = ({ step }: Chain[number], index: number) =>
		stepById(context, step) !== undefined && step !== chain[index - 1]?.step;
	if (!chain.every(isStop)) return null;
	const ways = chain.map(({ step, line }, index) =>
		wayOf(context, step, chain[index + 1]?.step ?? to, line),
	);
	return ways.every((way) => way !== null) ? ways : null;
}
