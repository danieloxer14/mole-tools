import {
	CODE_MODES,
	type CodeMode,
	type DoneItem,
	type Review,
	type Share,
} from "./model";
import { addShares, median, SIZES, type Size, sizeOf, sum } from "./stats";

/**
 * Code beside the two views of Flows. The user chooses the mode of each pull request, so
 * nothing here can say that a mode is better. It has no server code.
 */

/** A pull request is in a group from this share of its time on code. */
const GROUP_SHARE = 0.8;
const SHORT_MS = 60_000;
/** Fewer than this say nothing about the others, so there is no median. */
export const FEW = 5;
/** From here on, a time that is half as long can be seen. */
export const EARLY = 20;
const MANY = 80;
/** One number must be this many times the other one before the page says so. */
const DIFFERENT_TIMES = 1.5;
const DIFFERENT_SHARE = 0.2;

export type GroupId = CodeMode | "mixed";
export interface Group {
	id: GroupId;
	label: string;
	reviews: readonly Review[];
}
export interface Choices {
	/** Layers and Files are two groups. */
	isFilesApart: boolean;
	/** Both views of Flows are one group. */
	isFlowsTogether: boolean;
	hidesOwn: boolean;
}

export const codeTime = ({ codeMs }: Review): number =>
	sum(Object.values(codeMs));
/** A dot of such a review is hollow. */
export const isShort = (review: Review): boolean => codeTime(review) < SHORT_MS;

/** The ways to review that have a group. Layers and Files are always one. */
type Way = Exclude<GroupId, "files" | "mixed">;
export type WayOrMixed = Way | "mixed";

/** Null when no code was opened. */
export function groupOf(
	{ codeMs, hasOpenedCode }: Review,
	isFlowsTogether = false,
): WayOrMixed | null {
	const ms: Record<Way, number> = {
		layers: codeMs.layers + codeMs.files,
		flows: codeMs.flows + (isFlowsTogether ? codeMs.grouped : 0),
		grouped: isFlowsTogether ? 0 : codeMs.grouped,
	};
	const all = sum(Object.values(ms));
	if (!hasOpenedCode || all === 0) return null;
	const ways = ["layers", "flows", "grouped"] as const;
	return ways.find((way) => ms[way] >= GROUP_SHARE * all) ?? "mixed";
}

export const GROUP_LABELS: Record<GroupId, string> = {
	layers: "Layers",
	files: "Files",
	flows: "Flows",
	grouped: "Grouped flows",
	mixed: "Mixed",
};
export const CODE_LABEL = "Layers / Files";
export const BOTH_FLOWS_LABEL = "Flows (both)";

/** The part of each mode in the time on code of these reviews, without the unused ones. */
export function modeShares(
	reviews: readonly Review[],
): { mode: CodeMode; share: number }[] {
	const all = totalTime(reviews);
	return CODE_MODES.map((mode) => ({
		mode,
		share: all > 0 ? sum(reviews.map(({ codeMs }) => codeMs[mode])) / all : 0,
	})).filter(({ share }) => share > 0);
}

export interface Comparison {
	/** Only those that have a pull request. */
	groups: Group[];
	/** The groups to put beside each other: not Mixed, and both tabs of Code together. */
	sides: Group[];
	/** Approved, but no code was opened. */
	unopened: readonly Review[];
}

export function compare(
	all: readonly Review[],
	{ isFilesApart, isFlowsTogether, hidesOwn }: Choices,
): Comparison {
	const reviews = hidesOwn ? all.filter(({ isOwn }) => !isOwn) : all;
	const of = (id: WayOrMixed | null) =>
		reviews.filter((review) => groupOf(review, isFlowsTogether) === id);
	const isInFiles = ({ codeMs }: Review) => codeMs.files > codeMs.layers;
	const group = (
		id: GroupId,
		own: readonly Review[],
		label = GROUP_LABELS[id],
	): Group => ({ id, label, reviews: own });
	const hasReviews = (each: Group) => each.reviews.length > 0;
	const code = group("layers", of("layers"), CODE_LABEL);
	const flows = [
		group(
			"flows",
			of("flows"),
			isFlowsTogether ? BOTH_FLOWS_LABEL : GROUP_LABELS.flows,
		),
		group("grouped", of("grouped")),
	];
	return {
		sides: [code, ...flows].filter(hasReviews),
		unopened: of(null).filter(({ approval }) => approval !== null),
		groups: [
			...(isFilesApart
				? [
						group(
							"layers",
							code.reviews.filter((review) => !isInFiles(review)),
						),
						group("files", code.reviews.filter(isInFiles)),
					]
				: [code]),
			...flows,
			group("mixed", of("mixed")),
		].filter(hasReviews),
	};
}

// What the numbers can say.

export interface Advice {
	title: string;
	text: string;
}

const prs = (count: number) => `${count} ${count === 1 ? "PR" : "PRs"}`;

const MEDIAN_RULE = `A median needs ${FEW} PRs of one size in one group.`;

/** How much the numbers of this many pull requests can show. The best pair decides. */
export function adviceFor(sides: readonly Group[]): Advice {
	if (sides.length === 0)
		return {
			title: "No review to compare yet",
			text: `Review a PR in Layers, Files or Flows. ${MEDIAN_RULE}`,
		};
	const has = list(
		sides.map(({ label, reviews }) => `${label} has ${prs(reviews.length)}`),
	);
	const counts = sides.map(({ reviews }) => reviews.length);
	const least = counts.toSorted((a, b) => b - a)[1];
	if (least === undefined)
		return {
			title: "Nothing to compare yet",
			text: `${has}. A comparison needs two groups. ${MEDIAN_RULE}`,
		};
	const stepOf = (count: number) =>
		[FEW, EARLY, MANY].filter((step) => count >= step).length;
	const weaker = sides.filter(
		({ reviews }) => stepOf(reviews.length) < stepOf(least),
	);
	const have =
		weaker.length === 0
			? `${has}.`
			: `${has}. ${list(weaker.map(({ label }) => label))} has too few for what follows.`;
	if (least < FEW)
		return {
			title: "Too few PRs to compare",
			text: `${have} Each mark is one PR, and a few marks can be chance. ${MEDIAN_RULE}`,
		};
	if (least < EARLY)
		return {
			title: "Early: differences can be chance",
			text: `${have} From about ${EARLY} in each, you can trust a large difference, such as half the time. Smaller ones need more PRs.`,
		};
	if (least < MANY)
		return {
			title: "Only large differences count",
			text: `${have} You can trust a large difference, such as half the time. A difference of 30% needs about ${MANY} PRs in each.`,
		};
	return {
		title: "Enough PRs for differences of about 30%",
		text: `${have} Smaller differences can still be chance.`,
	};
}

export const importantShare = ({
	importantLines,
	lines,
}: Review): Share | null =>
	importantLines !== null && lines
		? { part: importantLines, whole: lines }
		: null;

export const known = <Value>(
	reviews: readonly Review[],
	numberOf: (review: Review) => Value | null,
): Value[] =>
	reviews.flatMap((review) => {
		const value = numberOf(review);
		return value === null ? [] : [value];
	});

export const ownShare = (reviews: readonly Review[]): number => {
	const all = known(reviews, ({ isOwn }) => isOwn);
	return all.length === 0 ? 0 : all.filter(Boolean).length / all.length;
};

/** One sentence beside numbers that look like a score. */
export function cautionFor(sides: readonly Group[]): string {
	const pairs = pairsOf(sides);
	if (pairs.length === 0)
		return "Too few PRs: this shows what happened, and not how the modes differ.";
	return pairs.some(([a, b]) => findDifferences(a, b).length > 0)
		? "The groups have different PRs, so a higher number is no win for a mode."
		: "The PRs of the groups are similar, but a difference can still be chance.";
}

/** Each two groups that both have enough pull requests. */
const pairsOf = (sides: readonly Group[]): [Group, Group][] => {
	const enough = sides.filter(({ reviews }) => reviews.length >= FEW);
	return enough.flatMap((first, index) =>
		enough.slice(index + 1).map((second): [Group, Group] => [first, second]),
	);
};

/** Says in words how the pull requests of the groups differ. */
export function differencesOf(sides: readonly Group[]): string {
	const pairs = pairsOf(sides);
	if (pairs.length === 0)
		return "There are too few PRs to say how the groups differ.";
	const few = sides.filter(({ reviews }) => reviews.length < FEW);
	const left =
		few.length > 0
			? ` ${list(few.map(({ label }) => label))} has too few PRs for this.`
			: "";
	const found = pairs.flatMap(([first, second]) => {
		const differences = findDifferences(first, second);
		return differences.length > 0
			? [
					`Compared with ${first.label}, ${second.label} has ${list(differences)}.`,
				]
			: [];
	});
	if (found.length === 0) {
		const names = [...new Set(pairs.flat().map(({ label }) => label))];
		return `The PRs of ${list(names)} are similar in size, important lines, files and own PRs.${left}`;
	}
	return `The groups have different PRs. ${found.join(" ")} A difference in the charts can come from this, and not from the mode.${left}`;
}

function findDifferences(
	{ reviews: first }: Group,
	{ reviews: second }: Group,
): string[] {
	const found = (
		[
			["larger PRs", "smaller PRs", ({ lines }) => lines, "changed lines"],
			[
				"more important lines",
				"fewer important lines",
				({ importantLines }) => importantLines,
				"",
			],
			["more files", "fewer files", ({ files }) => files, ""],
		] as const satisfies [
			string,
			string,
			(review: Review) => number | null,
			string,
		][]
	).flatMap(([more, fewer, numberOf, unit]) => {
		const a = median(known(first, numberOf));
		const b = median(known(second, numberOf));
		if (a === null || b === null || a === b) return [];
		if (Math.max(a, b) <= DIFFERENT_TIMES * Math.min(a, b)) return [];
		const number = (value: number) => Math.round(value).toLocaleString("en-US");
		return [
			`${b > a ? more : fewer} (${number(b)}${unit && ` ${unit}`} against ${number(a)})`,
		];
	});
	const [ownFirst, ownSecond] = [ownShare(first), ownShare(second)];
	if (Math.abs(ownFirst - ownSecond) > DIFFERENT_SHARE)
		found.push(
			`${ownSecond > ownFirst ? "more" : "fewer"} PRs of your own (${percent(ownSecond)} against ${percent(ownFirst)})`,
		);
	return found;
}

const percent = (share: number) => `${Math.round(share * 100)}%`;
const list = (parts: readonly string[]) =>
	parts.length < 2
		? parts.join("")
		: `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

// Charts by size.

export interface Point {
	value: number;
	review: Review;
}
export interface SizeRow {
	size: Size;
	groups: { group: Group; points: Point[] }[];
}

/** The pull requests of each size and group that have this number. */
export const bySize = (
	groups: readonly Group[],
	numberOf: (review: Review) => number | null,
): SizeRow[] =>
	SIZES.map(({ id }) => ({
		size: id,
		groups: groups.map((group) => ({
			group,
			points: group.reviews
				.filter(({ lines }) => sizeOf(lines) === id)
				.flatMap((review) => {
					const value = numberOf(review);
					return value === null ? [] : [{ value, review }];
				}),
		})),
	}));

/** Your own pull requests are not in it: you know that code, and do not approve it. */
export const approvalTime = ({ approvalMs, isOwn }: Review): number | null =>
	isOwn ? null : approvalMs;

export const perLine = (
	value: number | null,
	lines: number | null,
): number | null => (value !== null && lines ? value / lines : null);

export const doneShare = ({ doneLines, lines }: Review): number | null =>
	// New commits move lines, and then one line can have two numbers.
	lines ? Math.min(doneLines / lines, 1) : null;

export interface ComparableSize {
	size: Size;
	/** The groups that have a median in it. */
	labels: string[];
}

/** The sizes in which two or more groups have a median. Only those can be compared. */
export const comparableSizes = (rows: readonly SizeRow[]): ComparableSize[] =>
	rows
		.map(({ size, groups }) => ({
			size,
			labels: groups
				.filter(
					({ group, points }) => group.id !== "mixed" && points.length >= FEW,
				)
				.map(({ group }) => group.label),
		}))
		.filter(({ labels }) => labels.length > 1);

// Single files and steps.

export const ITEM_SIZES = [
	{ label: "1 to 10 lines", min: 1, max: 10 },
	{ label: "11 to 50 lines", min: 11, max: 50 },
	{ label: "51 to 200 lines", min: 51, max: 200 },
	{ label: "more than 200", min: 201, max: Number.POSITIVE_INFINITY },
] as const;

export interface ItemPoint extends DoneItem {
	review: Review;
}
export interface ItemGroup {
	id: CodeMode;
	label: string;
	items: ItemPoint[];
}

/** Each file and step that was opened and then marked, in the mode of its mark. */
export function itemsByMode(
	reviews: readonly Review[],
	{
		isFilesApart,
		isFlowsTogether,
	}: Pick<Choices, "isFilesApart" | "isFlowsTogether">,
): ItemGroup[] {
	const items = reviews.flatMap((review) =>
		review.items
			.filter(({ lines, ms }) => lines > 0 && ms > 0)
			.map((item) => ({ ...item, review })),
	);
	const of = (label: string, id: CodeMode, ...others: CodeMode[]) => ({
		id,
		label,
		items: items.filter(({ mode }) => mode === id || others.includes(mode)),
	});
	return [
		...(isFilesApart
			? [of(GROUP_LABELS.layers, "layers"), of(GROUP_LABELS.files, "files")]
			: [of(CODE_LABEL, "layers", "files")]),
		...(isFlowsTogether
			? [of(BOTH_FLOWS_LABEL, "flows", "grouped")]
			: [of(GROUP_LABELS.flows, "flows"), of(GROUP_LABELS.grouped, "grouped")]),
	].filter((each) => each.items.length > 0);
}

/** Many items of few pull requests are still few pull requests. */
export const hasMedian = (points: readonly { review: Review }[]): boolean =>
	new Set(points.map(({ review }) => review.id)).size >= FEW;

// Quality.

export interface Measure {
	id: string;
	label: string;
	/** What a reader should look at. */
	hint: string;
	/**
	 * Percent, percent of a time, a number for each 100 changed lines, a number, or an
	 * answer from 1 to 5.
	 */
	unit: "percent" | "time" | "per-100" | "count" | "answer";
	of: (review: Review) => Share | null;
	/** In place of a dash, when a group cannot have this. */
	none?: string;
}

const ofImportant =
	(part: (important: NonNullable<Review["important"]>) => number) =>
	({ important, importantLines }: Review): Share | null =>
		important && importantLines
			? { part: part(important), whole: importantLines }
			: null;
const one = (value: number | null): Share | null =>
	value === null ? null : { part: value, whole: 1 };
const some = (share: Share): Share | null => (share.whole > 0 ? share : null);

export const MEASURES: readonly Measure[] = [
	{
		id: "important-done",
		label: "Important lines done",
		hint: "High or Critical. Low is a bad sign",
		unit: "percent",
		of: ofImportant(({ done }) => done),
	},
	{
		id: "never-opened",
		label: "Important lines never opened",
		hint: "High is a bad sign",
		unit: "percent",
		of: ofImportant(({ neverOpened }) => neverOpened),
	},
	{
		id: "only-preview",
		label: "… of these, seen in a preview",
		hint: "Only Flows has previews",
		none: "no previews",
		unit: "percent",
		of: ({ important, codeMs }) =>
			important && codeMs.flows + codeMs.grouped > 0
				? { part: important.onlyPreview, whole: important.neverOpened }
				: null,
	},
	{
		id: "swept",
		label: "Important lines in a done layer, file never opened",
		hint: "High is a bad sign",
		unit: "percent",
		of: ofImportant(({ swept }) => swept),
	},
	{
		id: "done-unopened",
		label: "Files and steps done without opening",
		hint: "High is a bad sign",
		unit: "percent",
		of: ({ doneUnopened }) => some(doneUnopened),
	},
	{
		id: "before-end",
		label: "Done before the end of the code was seen",
		hint: "High is a bad sign",
		unit: "percent",
		of: ({ doneBeforeEnd }) => some(doneBeforeEnd),
	},
	{
		id: "opened-again",
		label: "Opened again after done",
		hint: "High: you were not finished",
		unit: "percent",
		of: ({ openedAgain }) => some(openedAgain),
	},
	{
		id: "taken-away",
		label: "Mark taken away",
		hint: "High: you were not finished",
		unit: "percent",
		of: ({ takenAway }) => some(takenAway),
	},
	{
		id: "comments",
		label: "Comments for each 100 changed lines",
		hint: "Lower in one group: look closer",
		unit: "per-100",
		of: ({ comments, lines }) =>
			lines ? { part: comments, whole: lines } : null,
	},
	{
		id: "important-comments",
		label: "Comments on important lines",
		hint: "Part of the comments sent",
		unit: "percent",
		of: ({ importantComments }) => some(importantComments),
	},
	{
		id: "remote-comments",
		label: "Your comments in the remote",
		hint: "High: something was missing here",
		unit: "count",
		of: ({ commentsInRemote }) => one(commentsInRemote),
	},
	{
		id: "taken-back",
		label: "Approvals taken back",
		hint: "Each one is a bad sign",
		unit: "percent",
		of: ({ approval, wasTakenBack }) =>
			approval === null ? null : { part: wasTakenBack ? 1 : 0, whole: 1 },
	},
	{
		id: "understanding",
		label: "How well you understood it, 1 to 5",
		hint: "Low is a bad sign",
		unit: "answer",
		of: ({ understanding }) => one(understanding),
	},
];

const hasLooks = ({ codeMs }: Review) => codeMs.flows + codeMs.grouped > 0;

/** If the user had to open code that he knew. This is no sign of quality. */
export const REPEATS: readonly Measure[] = [
	{
		id: "again",
		label: "Opened again",
		hint: "With Next, in a list, or in another flow. Part of all openings",
		unit: "percent",
		of: ({ repeats: { again, opens } }) => some({ part: again, whole: opens }),
	},
	{
		id: "again-time",
		label: "Time on code opened again",
		hint: "Part of the time on code",
		unit: "time",
		of: ({ repeats: { againMs, ms } }) => some({ part: againMs, whole: ms }),
	},
	{
		id: "looks",
		label: "Opened again for a look, or with Back",
		hint: "From a card, a name or a link. Not in the first number",
		none: "not known in Code",
		unit: "percent",
		of: (review) =>
			hasLooks(review)
				? some({ part: review.repeats.looks, whole: review.repeats.opens })
				: null,
	},
	{
		id: "looks-time",
		label: "Time on these looks",
		hint: "Part of the time on code",
		none: "not known in Code",
		unit: "time",
		of: (review) =>
			hasLooks(review)
				? some({ part: review.repeats.looksMs, whole: review.repeats.ms })
				: null,
	},
];

export interface MeasureValue {
	/** Null when there is nothing to divide by. */
	value: number | null;
	/** All pull requests together. */
	share: Share;
	/** That can have this at all. */
	prs: number;
}

/** All pull requests of a group together. An answer has no total, so it is a median. */
export function measure(
	{ of, unit }: Measure,
	reviews: readonly Review[],
): MeasureValue {
	const shares = known(reviews, of);
	const share = addShares(shares);
	const value =
		share.whole === 0
			? null
			: unit === "answer"
				? median(shares.map(({ part }) => part))
				: unit === "count"
					? share.part
					: share.part / share.whole;
	return { value, share, prs: shares.length };
}

/** The middle value of single pull requests, to put one of them beside it. */
export const medianOf = (
	{ of }: Measure,
	reviews: readonly Review[],
): number | null =>
	median(
		known(reviews, of)
			.filter(({ whole }) => whole > 0)
			.map(({ part, whole }) => part / whole),
	);

/** The done lines of a score in a group, as a part of all its lines with this score. */
export function doneOfScore(
	reviews: readonly Review[],
	score: 1 | 2 | 3 | 4 | 5,
): Share {
	return addShares(
		known(reviews, ({ scores, doneByScore }) =>
			scores
				? {
						part: Math.min(doneByScore[score], scores[score]),
						whole: scores[score],
					}
				: null,
		),
	);
}

export const totalTime = (reviews: readonly Review[]): number =>
	sum(reviews.map(codeTime));
