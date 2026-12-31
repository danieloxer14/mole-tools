import type { HostDiscussion } from "../../../../ports/git-host";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { type Arrival, arrivals, testHosts } from "../../flows/links";
import {
	type CodeLink,
	type CodePlace,
	type CodeSpan,
	type FlowStep,
	type FlowsContent,
	isTestStep,
	type LineRange,
	type StepLinkKind,
} from "../../flows/schema";
import {
	type ChangedLine,
	filePath,
	lineKey,
	stepFiles,
} from "../../flows/step-lines";
import type { ImportanceFile } from "../../importance";
import type { Draft } from "../../state";
import type { ImportanceRating } from "../importance";
import { readingOrder } from "./reading-order";

/**
 * What the screen shows, in two parts. The structure changes only with the content, so
 * a viewed mark or a comment makes only the status again.
 */

/** What a link says, read from its start and from its end. */
export const LINK_WORDS: Record<StepLinkKind, { to: string; from: string }> = {
	calls: { to: "Calls", from: "Called by" },
	implements: { to: "Implements", from: "Implemented by" },
	uses: { to: "Uses", from: "Used by" },
	tests: { to: "Tests", from: "Tested by" },
};
/** The order of the cards. */
const KIND_ORDER = Object.keys(LINK_WORDS);

/** A step on one side of the open step. */
export interface LinkedStep {
	stepId: string;
	/** For example "Calls" or "Used by". */
	word: string;
	link: CodeLink;
	/** Both steps are test code. The view hides these at first. */
	betweenTests: boolean;
}

/** A name in the step where a link starts or ends. */
export interface LinkedLine {
	/** The name in this step. */
	at: CodeSpan;
	/** The step at the other end, and the name there. */
	stepId: string;
	other: CodeSpan;
	kind: StepLinkKind;
	/** `to`: this step has the call. `from`: it has the code that is called. */
	direction: "to" | "from";
}

export interface StepView {
	id: string;
	/** Its number, such as "12". A test of step 12 has "12a". */
	label: string;
	step: FlowStep;
	/** It has only test code, or it belongs to the code that it tests. */
	isTest: boolean;
	/** The code that this test belongs to. Null for every other step. */
	host: string | null;
	/** Tests that belong to this step. */
	tests: readonly string[];
	/** Tests of this step that belong to other code. */
	alsoTestedBy: readonly string[];
	paths: readonly string[];
	/** The steps that call or use this one. */
	callers: readonly LinkedStep[];
	/** The steps that this one calls or uses. */
	needs: readonly LinkedStep[];
	/** Every place of these links in this step. */
	links: readonly LinkedLine[];
	/** Unchanged code that uses this step. */
	outsideUses: readonly CodePlace[];
}

export interface StopView {
	stepId: string;
	note: string;
	/** The line that the agent gave for the arrow. */
	way: CodePlace | null;
	arrival: Arrival;
}

export interface FlowView {
	id: string;
	name: string;
	stops: readonly StopView[];
	/** Each step one time, for the counters. */
	stepIds: readonly string[];
}

export interface FlowsModel {
	flows: readonly FlowView[];
	/** In the order of their numbers. The tests of a step come directly after it. */
	steps: readonly StepView[];
	byId: ReadonlyMap<string, StepView>;
}

export const placeKey = ({ path, line }: CodePlace) => `${path}:${line}`;

type Span = Omit<LineRange, "path">;

const letters = (index: number): string =>
	(index >= 26 ? letters(Math.floor(index / 26) - 1) : "") +
	String.fromCharCode(97 + (index % 26));

/** Tests come after all code, so a test that gets its code later moves no code step. */
const GROUPS = ["code", "test", "rest"] as const;
function groupOf(step: FlowStep): (typeof GROUPS)[number] {
	if (step.source === "rest") return "rest";
	return isTestStep(step) ? "test" : "code";
}

/** The links of each step, for its two sides and for its lines. */
function linksByStep(
	links: FlowsContent["links"],
	isTestCode: (stepId: string) => boolean,
) {
	const sides = {
		callers: new Map<string, LinkedStep[]>(),
		needs: new Map<string, LinkedStep[]>(),
	};
	const lines = new Map<string, LinkedLine[]>();
	const add = <T>(all: Map<string, T[]>, id: string, item: T) => {
		const own = all.get(id);
		if (own) own.push(item);
		else all.set(id, [item]);
	};
	for (const link of links) {
		if (link.source === "ai" || link.kind === "tests") continue;
		const { from, to, kind, proof } = link;
		const words = LINK_WORDS[kind];
		const betweenTests = isTestCode(from) && isTestCode(to);
		add(sides.needs, from, { stepId: to, word: words.to, link, betweenTests });
		add(sides.callers, to, {
			stepId: from,
			word: words.from,
			link,
			betweenTests,
		});
		for (const { from: use, declared } of proof.marks) {
			add(lines, from, {
				at: use,
				stepId: to,
				other: declared,
				kind,
				direction: "to",
			});
			add(lines, to, {
				at: declared,
				stepId: from,
				other: use,
				kind,
				direction: "from",
			});
		}
	}
	type Kind = { kind: StepLinkKind };
	const byKind = (a: Kind, b: Kind) =>
		KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
	const inOrder = (side: LinkedStep[] = []) =>
		side.toSorted(
			(a, b) =>
				byKind(a.link, b.link) || b.link.proof.places - a.link.proof.places,
		);
	return (id: string) => ({
		callers: inOrder(sides.callers.get(id)),
		needs: inOrder(sides.needs.get(id)),
		links: (lines.get(id) ?? []).toSorted(byKind),
	});
}

export function buildModel({
	steps: saved,
	links,
	flows,
	outsideUses,
}: Pick<
	FlowsContent,
	"steps" | "links" | "flows" | "outsideUses"
>): FlowsModel {
	const hosts = testHosts(links);
	const byHost = Map.groupBy(saved, ({ id }) => hosts.get(id) ?? null);
	const testsOf = (id: string) => (byHost.get(id) ?? []).map((test) => test.id);
	const needs = Map.groupBy(
		links.filter(({ kind }) => kind !== "tests"),
		({ from }) => from,
	);
	const testers = Map.groupBy(
		links.filter(({ kind }) => kind === "tests"),
		({ to }) => to,
	);

	const groups = Map.groupBy(byHost.get(null) ?? [], groupOf);
	const order = GROUPS.flatMap((group) =>
		readingOrder(
			(groups.get(group) ?? []).map(({ id }) => ({
				id,
				needs: (needs.get(id) ?? []).map(({ to }) => to),
			})),
		),
	);
	const labels = order.flatMap((id, index): [string, string][] => [
		[id, `${index + 1}`],
		...testsOf(id).map((test, place): [string, string] => [
			test,
			`${index + 1}${letters(place)}`,
		]),
	]);

	const savedById = new Map(saved.map((step) => [step.id, step]));
	const isTestCode = (id: string) => {
		const step = savedById.get(id);
		return hosts.has(id) || (step !== undefined && groupOf(step) === "test");
	};
	const linksOf = linksByStep(links, isTestCode);
	const usesOf = Map.groupBy(outsideUses, ({ step }) => step);
	const steps = labels.flatMap(([id, label]): StepView[] => {
		const step = savedById.get(id);
		if (!step) return [];
		const host = hosts.get(id) ?? null;
		return [
			{
				id,
				label,
				step,
				isTest: isTestCode(id),
				host,
				tests: testsOf(id),
				alsoTestedBy: (testers.get(id) ?? [])
					.filter(({ from }) => hosts.get(from) !== id)
					.map(({ from }) => from),
				paths: [
					...new Set([...step.ranges, ...step.files].map(({ path }) => path)),
				],
				...linksOf(id),
				outsideUses: [
					...new Map(
						(usesOf.get(id) ?? []).map(({ from }) => [placeKey(from), from]),
					).values(),
				],
			},
		];
	});
	return {
		flows: flows.map(({ id, name, stops }) => {
			const arrows = arrivals(stops, links);
			return {
				id,
				name,
				stops: stops.map(({ step, note, way }, index) => ({
					stepId: step,
					note,
					way,
					arrival: arrows[index] ?? null,
				})),
				stepIds: [...new Set(stops.map(({ step }) => step))],
			};
		}),
		steps,
		byId: new Map(steps.map((step) => [step.id, step])),
	};
}

export interface StepStatus {
	viewed: boolean;
	/** The highest existing score on the step's lines. */
	importance: ImportanceRating | null;
	drafts: number;
	discussions: number;
}

export type FlowsStatus = ReadonlyMap<string, StepStatus>;

export interface StatusInput {
	diff: readonly ParsedFileDiff[];
	viewed: FlowsContent["viewed"];
	/** Null when the scores are not ready. */
	importance: readonly ImportanceFile[] | null;
	drafts: readonly Draft[];
	discussions: readonly HostDiscussion[];
}

const covers = (range: LineRange, path: string, span: Span): boolean =>
	range.path === path &&
	range.side === span.side &&
	range.startLine <= span.endLine &&
	span.startLine <= range.endLine;

/** A score has the new path of its file, and a deleted line has the old one. */
const pathOf = (
	diff: readonly ParsedFileDiff[],
	path: string,
	{ side }: Span,
): string =>
	side === "old"
		? (diff.find((file) => filePath(file) === path)?.oldPath ?? path)
		: path;

export function buildStatus(
	model: FlowsModel,
	{ diff, viewed, importance, drafts, discussions }: StatusInput,
): FlowsStatus {
	// A large PR has thousands of scores, so none of them looks at all steps.
	const ranges = Map.groupBy(
		model.steps.flatMap(({ id, step }) =>
			step.ranges.map((range) => ({ id, range })),
		),
		({ range }) => range.path,
	);
	const byStep = (lines: readonly ChangedLine[]) =>
		Map.groupBy(lines, ({ path, side, line }) => {
			const span = { side, startLine: line, endLine: line };
			const owner = ranges
				.get(path)
				?.find(({ range }) => covers(range, path, span));
			return owner?.id ?? null;
		});

	const best = new Map<string, ImportanceRating>();
	for (const { path, spans } of importance ?? []) {
		for (const span of spans) {
			const own = pathOf(diff, path, span);
			for (const { id, range } of ranges.get(own) ?? [])
				if (span.score > (best.get(id)?.score ?? 0) && covers(range, own, span))
					best.set(id, { score: span.score, reason: span.reason });
		}
	}
	const draftsOf = byStep(drafts.flatMap((draft) => draftLine(draft) ?? []));
	const discussionsOf = byStep(
		discussions.flatMap((discussion) => discussionLine(discussion) ?? []),
	);
	return new Map(
		model.steps.map(({ id }) => [
			id,
			{
				viewed: viewed[id] !== undefined,
				importance: best.get(id) ?? null,
				drafts: draftsOf.get(id)?.length ?? 0,
				discussions: discussionsOf.get(id)?.length ?? 0,
			},
		]),
	);
}

export function viewedCount(
	stepIds: readonly string[],
	status: FlowsStatus,
): { viewed: number; total: number } {
	return {
		viewed: stepIds.filter((id) => status.get(id)?.viewed).length,
		total: stepIds.length,
	};
}

/** How many steps have lines in a scored span. A new score changes all of them. */
export function stepsWithSpan(
	model: FlowsModel,
	diff: readonly ParsedFileDiff[],
	path: string,
	span: Span,
): number {
	const own = pathOf(diff, path, span);
	return model.steps.filter(({ step }) =>
		step.ranges.some((range) => covers(range, own, span)),
	).length;
}

export function discussionLine({
	position,
}: Pick<HostDiscussion, "position">): ChangedLine | null {
	if (position?.newPath && position.newLine !== null)
		return { path: position.newPath, side: "new", line: position.newLine };
	if (position?.oldPath && position.oldLine !== null)
		return { path: position.oldPath, side: "old", line: position.oldLine };
	return null;
}

/** Null for a posted draft, because it is a discussion then. */
export function draftLine({
	selection,
	status,
}: Pick<Draft, "selection" | "status">): ChangedLine | null {
	return "side" in selection && status !== "posted"
		? { path: selection.path, side: selection.side, line: selection.endLine }
		: null;
}

/** How many of the discussions are on lines that no step shows. */
export function countOutside(
	discussions: readonly HostDiscussion[],
	{ steps }: FlowsModel,
	diff: readonly ParsedFileDiff[],
): number {
	const shown = new Set(
		steps.flatMap(({ step }) =>
			stepFiles(step, diff).flatMap(({ file, parts }) =>
				parts.flatMap(({ lines }) =>
					lines.flatMap(({ oldLine, newLine }) => [
						lineKey({
							path: file.newPath ?? "",
							side: "new",
							line: newLine ?? 0,
						}),
						lineKey({
							path: file.oldPath ?? "",
							side: "old",
							line: oldLine ?? 0,
						}),
					]),
				),
			),
		),
	);
	return discussions.filter((discussion) => {
		const line = discussionLine(discussion);
		return line !== null && !shown.has(lineKey(line));
	}).length;
}
