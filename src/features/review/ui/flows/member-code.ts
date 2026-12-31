import type { CodeRange } from "../../flows/step-lines";
import type { FlowsModel, MemberCode, StepView } from "./model";

/** More than this makes the page of a step long. The others start folded. */
const SHOWN_SECTIONS = 4;
/** Longer code shows its start, and a button for the rest. */
const LONG = 40;
const START_LINES = 25;

/** The code of one or more members, as a part of the diff. */
export interface MemberSection extends CodeRange {
	/** The same for the start and for all of it. */
	id: string;
	path: string;
	names: readonly string[];
	/** Lines after `endLine` that the section does not show yet. */
	linesLeft: number;
}

/** Members whose code is not one place in the same file, so no code is shown. */
export type MemberElsewhere = Pick<MemberCode, "name" | "places">;

export interface MemberSections {
	sections: readonly MemberSection[];
	/** The names in the sections that start folded. */
	folded: readonly string[];
	elsewhere: readonly MemberElsewhere[];
}

/** What to show for the members in one file. Members that other steps use come first. */
export function memberSections(
	members: readonly MemberCode[],
	path: string,
	{
		showAll = false,
		whole = new Set(),
	}: { showAll?: boolean; whole?: ReadonlySet<string> } = {},
): MemberSections {
	const own = members.filter(({ member }) => member.path === path);
	const hasCodeHere = ({ places: [first, ...others] }: MemberCode) =>
		first?.isCode === true && others.length === 0 && first.path === path;
	const here = own
		.filter(hasCodeHere)
		.toSorted((a, b) => Number(b.isLinked) - Number(a.isLinked));
	// One function can be the code of two members.
	const groups = [
		...Map.groupBy(
			here,
			({ places: [place] }) => `${place?.startLine}-${place?.endLine}`,
		),
	];
	const isShown = (group: readonly MemberCode[], index: number) =>
		showAll ||
		(index < SHOWN_SECTIONS && group.some(({ isLinked }) => isLinked));
	return {
		sections: groups.flatMap(([id, group], index) => {
			const place = group[0]?.places[0];
			if (!place || !isShown(group, index)) return [];
			const { startLine, endLine } = place;
			const isCut = endLine - startLine >= LONG && !whole.has(id);
			const end = isCut ? startLine + START_LINES - 1 : endLine;
			return [
				{
					id,
					path,
					names: group.map(({ name }) => name),
					startLine,
					endLine: end,
					linesLeft: endLine - end,
				},
			];
		}),
		folded: groups.flatMap(([, group], index) =>
			isShown(group, index) ? [] : group.map(({ name }) => name),
		),
		elsewhere: own.filter((member) => !hasCodeHere(member)),
	};
}

/** The steps that changed this code. */
export const stepsIn = (
	{ steps }: Pick<FlowsModel, "steps">,
	{ path, startLine, endLine }: CodeRange & { path: string },
): StepView[] =>
	steps.filter(({ step }) =>
		step.ranges.some(
			(range) =>
				range.path === path &&
				range.side === "new" &&
				range.startLine <= endLine &&
				startLine <= range.endLine,
		),
	);

export const listOf = (names: readonly string[]) =>
	names.length > 1
		? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
		: (names[0] ?? "");
