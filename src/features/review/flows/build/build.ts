import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { badLines, toSteps } from "../coverage";
import { showsWay } from "../links";
import { createOrderReader } from "../run-order";
import {
	type Analysis,
	type BuildFailure,
	type BuildProgress,
	type CodeLink,
	type FlowStep,
	type FlowStop,
	type FlowsContent,
	isTestPath,
	isTestStep,
	type LeftOutFlow,
} from "../schema";
import { filePath } from "../step-lines";
import type { Ask, BuildSource, Question } from "./ask";
import { askMissing } from "./check";
import { fileBatches, stepBatches } from "./input";
import { MAX_STEP_CALLS } from "./limits";
import { isLarge } from "./message";
import { flowLimit, type Plan, type PlannedFlow, planFlows } from "./plan";
import { askSteps, plainSteps } from "./steps";
import { askTestLinks, testWork } from "./tests";
import { askTexts, type ReadBase } from "./texts";
import { type TraceContext, traceFlow } from "./trace";

/** A build that cannot give any flows. */
export class BuildError extends Error {
	constructor(readonly failure: BuildFailure) {
		super(failure.detail ?? failure.kind);
	}
}

export type Answer<T> = { ok: true; output: T } | { ok: false; error: string };
/** Sends one question to the agent, and checks the answer. */
export type Call = <T>(question: Question<T>) => Promise<Answer<T>>;

/** What a build makes. The viewed marks are of the user. */
export type BuiltContent = Omit<FlowsContent, "viewed">;

export interface BuildInput {
	pullRequest: BuildSource["pullRequest"];
	/** The final diff, also with the files that `isIgnored` hides. */
	diff: readonly ParsedFileDiff[];
	isIgnored: (path: string) => boolean;
	readBase: ReadBase;
}

export interface BuildTools {
	call: Call;
	analyse: (steps: readonly FlowStep[]) => Promise<Analysis>;
	/** Gets every new state. The content is null until the steps have their links. */
	onChange: (content: BuiltContent | null, progress: BuildProgress) => void;
	/** After an abort, the build throws. */
	signal: AbortSignal;
}

/** Makes the steps, and beside them a plan. Then the flows and the texts. */
export async function buildFlows(
	{ pullRequest, diff, isIgnored, readBase }: BuildInput,
	{ call, analyse, onChange, signal }: BuildTools,
): Promise<BuiltContent> {
	const source: BuildSource = {
		pullRequest,
		diff: diff.filter((file) => !isIgnored(filePath(file))),
	};
	const batches = fileBatches(source.diff);
	// Product code goes first when there are too many.
	const asked = new Set(
		batches
			.toSorted((a, b) => Number(hasProduct(b)) - Number(hasProduct(a)))
			.slice(0, MAX_STEP_CALLS),
	);
	const progress: BuildProgress = {
		steps: { done: 0, total: asked.size },
		flows: { done: 0, total: 0 },
		tests: { done: 0, total: 0 },
		texts: { done: 0, total: 0 },
	};
	const failedCalls: FlowsContent["notes"]["failedCalls"] = {};
	let content: BuiltContent | null = null;
	let lastError: string | null = null;
	const change = (next: Partial<BuiltContent> = {}) => {
		if (content)
			content = {
				...content,
				...next,
				notes: { ...content.notes, failedCalls: { ...failedCalls } },
			};
		onChange(content, structuredClone(progress));
	};
	const ask: Ask = async (question) => {
		const answer = await call(question);
		signal.throwIfAborted();
		if (answer.ok) return answer.output;
		failedCalls[question.kind] = (failedCalls[question.kind] ?? 0) + 1;
		lastError = answer.error;
		return null;
	};

	const makeSteps = async () => {
		const parts = await Promise.all(
			batches.map(async (files, index) => {
				if (!asked.has(files)) return plainSteps(files);
				const steps = await askSteps(ask, source, files, index + 1);
				progress.steps.done++;
				change();
				return steps ?? plainSteps(files);
			}),
		);
		if (asked.size > 0 && failedCalls.steps === asked.size)
			throw new BuildError({ kind: "agent", detail: lastError });
		const large = plainSteps(
			source.diff.filter((file) => file.hunks.length > 0 && isLarge(file)),
		);
		const steps = toSteps([...parts.flat(), ...large], diff, isIgnored);
		const bad = badLines(steps, diff);
		if (bad.length > 0)
			throw new BuildError({
				kind: "bug",
				detail: `${bad.length} changed lines are not in exactly one step`,
			});
		return steps;
	};

	const writeTexts = async (steps: readonly FlowStep[]) => {
		const own = stepBatches(
			steps.filter(({ source }) => source === "agent"),
			source.diff,
		);
		progress.texts.total = own.length;
		await Promise.all(
			own.map(async (batch, index) => {
				const texts = await askTexts(ask, source, batch, readBase, index + 1);
				progress.texts.done++;
				change({
					steps: content?.steps.map((step) => ({
						...step,
						...texts.get(step.id),
					})),
				});
			}),
		);
	};

	/** A test moves to its code when both answers about it are there. */
	const findTests = async (
		steps: readonly FlowStep[],
		links: readonly CodeLink[],
	) => {
		const work = testWork(source, steps, links);
		progress.tests.total = 2 * work.batches.length;
		await Promise.all(
			work.batches.map(async (_, index) => {
				const found = await askTestLinks(ask, source, work, index, () => {
					progress.tests.done++;
					change();
				});
				if (content) change({ links: [...content.links, ...found] });
			}),
		);
	};

	/** The most important flow is first, so a flow waits for the ones before it. */
	const addFlows = async (
		context: TraceContext,
		planned: readonly PlannedFlow[],
		first: number,
	) => {
		progress.flows.total += planned.length;
		const traced = planned.map(async (plan, index) => {
			const stops = await traceFlow(context, plan, first + index);
			progress.flows.done++;
			change();
			return stops;
		});
		const show = async () => {
			for (const [index, { name }] of planned.entries()) {
				const stops = (await traced[index]) ?? [];
				if (!content) return;
				const { flows, leftOutFlows, links } = content;
				const reason = whyLeftOut(stops, { flows, links });
				change(
					reason
						? { leftOutFlows: [...leftOutFlows, { name, reason }] }
						: { flows: [...flows, { id: `f${first + index}`, name, stops }] },
				);
			}
		};
		await Promise.all([show(), ...traced]);
	};

	/** The flows of the plan, and then flows for what they do not show. */
	const makeFlows = async (
		context: TraceContext,
		{ flows: planned, behaviours }: Plan,
	) => {
		// The check is one more call.
		if (behaviours.length > 0) progress.flows.total++;
		await addFlows(context, planned, 1);
		if (behaviours.length === 0 || !content) return;
		const { flows, leftOutFlows, steps } = content;
		// A flow that is left out is named already, for all that it was planned for.
		const named = new Set(leftOutFlows.map(({ name }) => name));
		const open = behaviours.filter(({ flow }) => !flow || !named.has(flow));
		const missing =
			open.length > 0
				? await askMissing(ask, source, {
						behaviours: open,
						flows,
						steps,
						diff: source.diff,
					})
				: null;
		// Nobody looked for these, and no flow was planned for them.
		const unknown = missing
			? []
			: open.filter(({ flow }) => !flows.some(({ name }) => name === flow));
		progress.flows.done++;
		const room = flowLimit(source.diff) - flows.length;
		const added = missing?.flows.slice(0, room) ?? [];
		const hasFlow = new Set(added.flatMap((flow) => flow.behaviours));
		const noRoom = new Set(
			(missing?.flows.slice(room) ?? [])
				.flatMap((flow) => flow.behaviours)
				.filter((name) => !hasFlow.has(name)),
		);
		change({
			leftOutFlows: [
				...leftOutFlows,
				...[...noRoom].map((name) => ({ name, reason: "limit" as const })),
				...(missing?.leftOut ?? []),
				...unknown.map(({ what }) => ({
					name: what,
					reason: "failed" as const,
				})),
			],
		});
		await addFlows(context, added, planned.length + 1);
	};

	const makeContent = async (planning: Promise<Plan>) => {
		const steps = await makeSteps();
		const analysis = await analyse(steps);
		signal.throwIfAborted();
		const facts = analysis.status === "ready" ? analysis.facts : null;
		const links = facts?.links ?? [];
		content = {
			steps,
			links,
			outsideUses: facts?.outsideUses ?? [],
			implementations: facts?.implementations ?? [],
			flows: [],
			leftOutFlows: [],
			notes: {
				noAnalysis: analysis.status === "none" ? analysis.reason : null,
				failedCalls,
			},
		};
		change();
		const context: TraceContext = {
			ask,
			source,
			steps: steps.filter(
				(step) => step.source !== "rest" && !isTestStep(step),
			),
			links,
			runsBefore: createOrderReader(facts?.blocks ?? []),
		};
		await Promise.all([
			planning.then((plan) => makeFlows(context, plan)),
			writeTexts(steps),
			findTests(steps, links),
		]);
		return content;
	};

	change();
	const planning = planFlows(ask, source);
	const [built] = await Promise.all([makeContent(planning), planning]);
	return built;
}

const hasProduct = (files: readonly ParsedFileDiff[]) =>
	files.some((file) => !isTestPath(filePath(file)));

/** Null when the flow shows. */
function whyLeftOut(
	stops: readonly FlowStop[],
	{ flows, links }: Pick<FlowsContent, "flows" | "links">,
): LeftOutFlow["reason"] | null {
	const pathOf = (each: readonly FlowStop[]) =>
		each.map(({ step }) => step).join(" ");
	if (stops.length === 0) return "failed";
	if (stops.length === 1) return "one-step";
	if (flows.some((flow) => pathOf(flow.stops) === pathOf(stops))) return "same";
	return showsWay({ stops: [...stops] }, links) ? null : "gaps";
}
