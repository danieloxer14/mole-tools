import type { CodeSpan } from "../../flows/schema";
import type { TextRange } from "../word-diff";
import { LINK_WORDS, type LinkedLine, placeKey, type StepView } from "./model";

/** A linked step, as a line or a name of the open step leads to it. */
export interface LinkTarget {
	stepId: string;
	/** For example "Called by". */
	word: string;
	/** The name at the other end. Null when only the AI has the link. */
	other: CodeSpan | null;
}

/** One name on a line. The same word can be there again, with other links. */
export interface LinkedName extends TextRange {
	label: string;
	targets: readonly LinkTarget[];
}

/** One line of the open step, with all links that start or end on it. */
export interface LineLinks {
	/** From `placeKey`. */
	id: string;
	/** In the order of the line. */
	names: readonly LinkedName[];
	label: string;
	targets: readonly LinkTarget[];
}

type LabelOf = (stepId: string) => string;

const wordOf = ({ kind, direction }: LinkedLine) => LINK_WORDS[kind][direction];

/** Short text for one group: "Called by 12", "Uses 3 steps" or "Calls 14 · 1 of 4". */
function groupLabel(
	here: readonly LinkedLine[],
	all: readonly LinkedLine[],
	labelOf: LabelOf,
): string[] {
	const [first] = here;
	if (!first) return [];
	const words = new Set(here.map(wordOf));
	// A call also uses the code.
	const word =
		words.size === 1 ? wordOf(first) : LINK_WORDS.uses[first.direction];
	const steps = new Set(here.map(({ stepId }) => stepId));
	if (steps.size > 1) return [`${word} ${steps.size} steps`];
	const places = [
		...new Set(
			all
				.filter(
					({ stepId, direction }) =>
						stepId === first.stepId && direction === first.direction,
				)
				.map(({ at }) => at)
				.toSorted((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
				.map(placeKey),
		),
	];
	const count =
		places.length > 1
			? ` · ${places.indexOf(placeKey(first.at)) + 1} of ${places.length}`
			: "";
	return [`${word} ${labelOf(first.stepId)}${count}`];
}

const labelFor = (
	here: readonly LinkedLine[],
	all: readonly LinkedLine[],
	labelOf: LabelOf,
): string =>
	[
		{ word: "", has: isFrom(false, false) },
		{ word: "", has: ({ direction }: LinkedLine) => direction === "to" },
		{ word: "", has: isFrom(true, false) },
		{ word: "AI link: ", has: isFrom(true, true) },
	]
		.flatMap(({ word, has }) =>
			groupLabel(here.filter(has), all, labelOf).map((label) =>
				word ? `${word}${label.toLowerCase()}` : label,
			),
		)
		.join(", ");

const isFrom =
	(isTest: boolean, isAi: boolean) =>
	({ direction, kind, other }: LinkedLine) =>
		direction === "from" &&
		(kind === "tests") === isTest &&
		(other === null) === isAi;

/** One entry for each step, with its first link. */
function targetsOf(here: readonly LinkedLine[]): LinkTarget[] {
	const targets = new Map<string, LinkTarget>();
	for (const link of here)
		if (!targets.has(link.stepId))
			targets.set(link.stepId, {
				stepId: link.stepId,
				word: wordOf(link),
				other: link.other,
			});
	return [...targets.values()];
}

/** The lines of one file where a link of the step starts or ends, by their number. */
export function linkLines(
	{ links }: Pick<StepView, "links">,
	path: string,
	labelOf: LabelOf,
): ReadonlyMap<number, LineLinks> {
	const own = links.filter(({ at }) => at.path === path);
	return new Map(
		[...Map.groupBy(own, ({ at }) => at.line)].map(([line, here]) => [
			line,
			{
				id: placeKey({ path, line }),
				names: [...Map.groupBy(here, ({ name }) => name?.start)]
					.flatMap(([, links]) => {
						const name = links[0]?.name;
						return name
							? [
									{
										...name,
										label: labelFor(links, own, labelOf),
										targets: targetsOf(links),
									},
								]
							: [];
					})
					.sort((a, b) => a.start - b.start),
				label: labelFor(here, links, labelOf),
				targets: targetsOf(here),
			},
		]),
	);
}

/** File names, with as many folders as it takes to tell different files apart. */
export function shortPaths(
	paths: readonly string[],
): ReadonlyMap<string, string> {
	const all = [...new Set(paths)];
	const endOf = (path: string, parts: number) =>
		path.split("/").slice(-parts).join("/");
	return new Map(
		all.map((path) => {
			const isShared = (parts: number) =>
				all.some(
					(other) =>
						other !== path && endOf(other, parts) === endOf(path, parts),
				);
			let parts = 1;
			while (parts < path.split("/").length && isShared(parts)) parts++;
			return [path, endOf(path, parts)];
		}),
	);
}
