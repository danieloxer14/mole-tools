import {
	type CodeFacts,
	type CodeLink,
	type CodePlace,
	type CodeSpan,
	type FlowStep,
	isTestPath,
	isTestStep,
	type StepLinkKind,
} from "../schema";
import { hasLine } from "../step-lines";
import { type CodeGraph, type Definition, spanKey } from "./edges";

export type AnalysedStep = Pick<FlowStep, "id" | "source" | "ranges">;

/** The step of each changed line at head, by path and line. */
export type LineOwners = ReadonlyMap<string, ReadonlyMap<number, string>>;

type Mark = CodeLink["proof"]["marks"][number];
type StepFacts = Omit<CodeFacts, "blocks">;

/** The strongest kind is first. A test also calls the code, and a call also uses it. */
const KINDS: StepLinkKind[] = ["tests", "implements", "calls", "uses"];

const placeOf = ({ path, line }: CodePlace): CodePlace => ({ path, line });
const spanOf = ({
	path,
	line,
	startColumn,
	endColumn,
}: CodeSpan): CodeSpan => ({ path, line, startColumn, endColumn });

const isSupportPath = (path: string) =>
	isTestPath(path) || /\.stories\.|(^|\/)\.?storybook\//.test(path);

/** Deleted lines have no links, and "Other changes" has code that belongs to no step. */
export function lineOwners(steps: readonly AnalysedStep[]): LineOwners {
	const owners = new Map<string, Map<number, string>>();
	for (const { id, source, ranges } of steps) {
		if (source === "rest") continue;
		for (const { path, side, startLine, endLine } of ranges) {
			if (side === "old") continue;
			const lines = owners.get(path) ?? new Map<number, string>();
			for (let line = startLine; line <= endLine; line++) lines.set(line, id);
			owners.set(path, lines);
		}
	}
	return owners;
}

export function linkSteps(
	steps: readonly AnalysedStep[],
	owners: LineOwners,
	graph: CodeGraph,
): StepFacts {
	const ownerOf = ({ path, line }: CodePlace) => owners.get(path)?.get(line);
	const declared = [...owners.keys()]
		.flatMap((path) => graph.definitionsIn(path))
		.filter(ownerOf);
	return {
		links: linksBetween(steps, owners, graph),
		outsideUses: outsideUses(steps, declared, ownerOf, graph),
		implementations: implementations(declared, ownerOf, graph),
	};
}

type OwnerOf = (place: CodePlace) => string | undefined;

/** One link for each pair of steps and direction, with the strongest kind. */
function linksBetween(
	steps: readonly AnalysedStep[],
	owners: LineOwners,
	graph: CodeGraph,
): CodeLink[] {
	// Code that has its own test in the same step is still code.
	const tests = new Set(steps.filter(isTestStep).map(({ id }) => id));
	const found = new Map<
		string,
		{ link: Omit<CodeLink, "proof">; first: Edge; marks: Map<string, Mark> }
	>();
	for (const edge of stepEdges(tests, owners, graph)) {
		const { from, to, kind, mark } = edge;
		const pair = `${from} ${to}`;
		const link = { from, to, kind, source: "code" as const };
		const saved = found.get(pair) ?? { link, first: edge, marks: new Map() };
		found.set(pair, saved);
		if (KINDS.indexOf(kind) < KINDS.indexOf(saved.link.kind)) {
			saved.link = link;
			saved.first = edge;
		}
		// One name can use a thing in two ways, such as a shorthand. It is marked once.
		saved.marks.set(`${spanKey(mark.from)}\0${spanKey(mark.declared)}`, mark);
	}
	return [...found.values()].map(({ link, first, marks }) => ({
		...link,
		proof: {
			name: first.name,
			from: placeOf(first.mark.from),
			to: first.changed,
			places: new Set([...marks.values()].map(({ from }) => spanKey(from)))
				.size,
			marks: [...marks.values()],
		},
	}));
}

interface Edge {
	from: string;
	to: string;
	kind: StepLinkKind;
	name: string;
	mark: Mark;
	/** The changed line of the definition. */
	changed: CodePlace;
}

function* stepEdges(
	tests: ReadonlySet<string>,
	owners: LineOwners,
	graph: CodeGraph,
): Generator<Edge> {
	for (const [path, lines] of owners)
		for (const { role, from, to } of graph.edgesFrom(path)) {
			const start = lines.get(from.line);
			const end = start && changedPart(to, owners);
			if (!start || !end || start === end.step) continue;
			yield {
				from: start,
				to: end.step,
				kind: tests.has(start) && !isTestPath(to.path) ? "tests" : role,
				name: to.name,
				mark: { from, declared: spanOf(to) },
				changed: { path: to.path, line: end.line },
			};
		}
}

/** The step of a definition, and the changed line that proves it. */
function changedPart(
	{ path, line, kind, startLine, endLine }: Definition,
	owners: LineOwners,
): { step: string; line: number } | null {
	const lines = owners.get(path);
	const own = lines?.get(line);
	if (own) return { step: own, line };
	// The members of an old type or class have their own links.
	if (!lines || kind !== "value") return null;
	// An old function belongs to a step when only that step changed it.
	let step: string | undefined;
	let firstLine = startLine;
	for (let inside = startLine; inside <= endLine; inside++) {
		const owner = lines.get(inside);
		if (!owner || owner === step) continue;
		if (step) return null;
		step = owner;
		firstLine = inside;
	}
	return step ? { step, line: firstLine } : null;
}

function outsideUses(
	steps: readonly AnalysedStep[],
	declared: readonly Definition[],
	ownerOf: OwnerOf,
	graph: CodeGraph,
): CodeFacts["outsideUses"] {
	const rest = steps.filter(({ source }) => source === "rest");
	const isChanged = (place: CodePlace) =>
		ownerOf(place) !== undefined ||
		rest.some((step) =>
			hasLine(step, { path: place.path, side: "new", line: place.line }),
		);
	const uses = new Map<string, CodeFacts["outsideUses"][number]>();
	for (const { from, to } of graph.edgesTo(declared)) {
		const step = ownerOf(to);
		if (step && !isChanged(from))
			uses.set(`${step}\0${spanKey(from)}`, {
				step,
				from: placeOf(from),
				name: to.name,
			});
	}
	return [...uses.values()];
}

function implementations(
	declared: readonly Definition[],
	ownerOf: OwnerOf,
	graph: CodeGraph,
): CodeFacts["implementations"] {
	return declared.flatMap((member) => {
		const step = ownerOf(member);
		if (!step || !member.isTypeMember) return [];
		// A false version in a test says nothing about the product.
		const code = graph
			.implementationsOf(member)
			.filter(({ path }) => isSupportPath(member.path) || !isSupportPath(path));
		if (code.length === 0) return [];
		const places = new Map(code.map((found) => [spanKey(found), found]));
		return [
			{
				step,
				name: member.name,
				member: spanOf(member),
				places: [...places.values()].map(
					({ path, startLine, endLine, isTypeMember }) => ({
						path,
						startLine,
						endLine,
						isCode: !isTypeMember,
					}),
				),
			},
		];
	});
}
