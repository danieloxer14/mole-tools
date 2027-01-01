import type { CodeMode, DoneItem, Review, Share } from "./model";
import { addShares, median, SIZES, type Size, sizeOf, sum } from "./stats";

/**
 * Layers and Files beside Flows. The user chooses the mode of each pull request, so nothing
 * here can say that a mode is better. It has no server code.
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
	hidesOwn: boolean;
}

export const codeTime = ({ codeMs }: Review): number =>
	codeMs.layers + codeMs.files + codeMs.flows;
/** A dot of such a review is hollow. */
export const isShort = (review: Review): boolean => codeTime(review) < SHORT_MS;

/** The part of Flows in the time on code. Null when no code was opened. */
export function flowsShare(review: Review): number | null {
	const all = codeTime(review);
	return review.hasOpenedCode && all > 0 ? review.codeMs.flows / all : null;
}

export function groupOf(review: Review): "layers" | "flows" | "mixed" | null {
	const flows = flowsShare(review);
	if (flows === null) return null;
	if (flows >= GROUP_SHARE) return "flows";
	return 1 - flows >= GROUP_SHARE ? "layers" : "mixed";
}

export const GROUP_LABELS: Record<GroupId, string> = {
	layers: "Layers",
	files: "Files",
	flows: "Flows",
	mixed: "Mixed",
};
export const CODE_LABEL = "Layers / Files";

export interface Comparison {
	groups: Group[];
	/** Always both tabs of Code together. */
	code: readonly Review[];
	flows: readonly Review[];
	/** Approved, but no code was opened. */
	unopened: readonly Review[];
}

export function compare(
	all: readonly Review[],
	{ isFilesApart, hidesOwn }: Choices,
): Comparison {
	const reviews = hidesOwn ? all.filter(({ isOwn }) => !isOwn) : all;
	const of = (id: ReturnType<typeof groupOf>) =>
		reviews.filter((review) => groupOf(review) === id);
	const code = of("layers");
	const flows = of("flows");
	const isInFiles = ({ codeMs }: Review) => codeMs.files > codeMs.layers;
	const group = (
		id: GroupId,
		own: readonly Review[],
		label = GROUP_LABELS[id],
	): Group => ({ id, label, reviews: own });
	return {
		code,
		flows,
		unopened: of(null).filter(({ approval }) => approval !== null),
		groups: [
			...(isFilesApart
				? [
						group(
							"layers",
							code.filter((review) => !isInFiles(review)),
						),
						group("files", code.filter(isInFiles)),
					]
				: [group("layers", code, CODE_LABEL)]),
			group("flows", flows),
			group("mixed", of("mixed")),
		],
	};
}

// What the numbers can say.

export interface Advice {
	title: string;
	text: string;
}

const prs = (count: number) => `${count} ${count === 1 ? "PR" : "PRs"}`;

const MEDIAN_RULE = `A median needs ${FEW} PRs of one size in one group.`;

/** How much the numbers of this many pull requests can show. */
export function adviceFor(code: number, flows: number): Advice {
	const have = `${CODE_LABEL} has ${prs(code)}, and Flows has ${prs(flows)}.`;
	const least = Math.min(code, flows);
	if (code + flows === 0)
		return {
			title: "No review to compare yet",
			text: `Review a PR in Layers, Files or Flows. ${MEDIAN_RULE}`,
		};
	if (least === 0)
		return {
			title: "Nothing to compare yet",
			text: `${have} A comparison needs both. ${MEDIAN_RULE}`,
		};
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
export function cautionFor(
	code: readonly Review[],
	flows: readonly Review[],
): string {
	if (Math.min(code.length, flows.length) < FEW)
		return "Too few PRs: this shows what happened, and not how the modes differ.";
	return findDifferences(code, flows).length > 0
		? "The groups have different PRs, so a higher number is no win for a mode."
		: "The PRs of the groups are similar, but a difference can still be chance.";
}

/** Says in words how the pull requests of the two groups differ. */
export function differencesOf(
	code: readonly Review[],
	flows: readonly Review[],
): string {
	if (Math.min(code.length, flows.length) < FEW)
		return "There are too few PRs to say how the groups differ.";
	const found = findDifferences(code, flows);
	if (found.length === 0)
		return `The PRs of ${CODE_LABEL} and Flows are similar in size, important lines, files and own PRs.`;
	return `The groups have different PRs. Compared with ${CODE_LABEL}, Flows has ${list(found)}. A difference in the charts can come from this, and not from the mode.`;
}

function findDifferences(
	code: readonly Review[],
	flows: readonly Review[],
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
		const a = median(known(code, numberOf));
		const b = median(known(flows, numberOf));
		if (a === null || b === null || a === b) return [];
		if (Math.max(a, b) <= DIFFERENT_TIMES * Math.min(a, b)) return [];
		const number = (value: number) => Math.round(value).toLocaleString("en-US");
		return [
			`${b > a ? more : fewer} (${number(b)}${unit && ` ${unit}`} against ${number(a)})`,
		];
	});
	const [ownCode, ownFlows] = [ownShare(code), ownShare(flows)];
	if (Math.abs(ownCode - ownFlows) > DIFFERENT_SHARE)
		found.push(
			`${ownFlows > ownCode ? "more" : "fewer"} PRs of your own (${percent(ownFlows)} against ${percent(ownCode)})`,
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

/** In which sizes both sides have a median. Only those can be compared. */
export function comparableSizes(rows: readonly SizeRow[]): Size[] {
	const hasOne = ({ groups }: SizeRow, ids: readonly GroupId[]) =>
		groups.some(
			({ group, points }) => ids.includes(group.id) && points.length >= FEW,
		);
	return rows
		.filter((row) => hasOne(row, ["layers", "files"]) && hasOne(row, ["flows"]))
		.map(({ size }) => size);
}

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

/** Each file and step that was opened and then marked, in the mode of its mark. */
export function itemsByMode(
	reviews: readonly Review[],
	isFilesApart: boolean,
): { id: CodeMode; label: string; items: ItemPoint[] }[] {
	const items = reviews.flatMap((review) =>
		review.items
			.filter(({ lines, ms }) => lines > 0 && ms > 0)
			.map((item) => ({ ...item, review })),
	);
	const of = (...modes: CodeMode[]) =>
		items.filter(({ mode }) => modes.includes(mode));
	return [
		...(isFilesApart
			? [
					{
						id: "layers" as const,
						label: GROUP_LABELS.layers,
						items: of("layers"),
					},
					{
						id: "files" as const,
						label: GROUP_LABELS.files,
						items: of("files"),
					},
				]
			: [
					{
						id: "layers" as const,
						label: CODE_LABEL,
						items: of("layers", "files"),
					},
				]),
		{ id: "flows", label: GROUP_LABELS.flows, items: of("flows") },
	];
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
	/** Percent, a number for each 100 changed lines, a number, or an answer from 1 to 5. */
	unit: "percent" | "per-100" | "count" | "answer";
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
			important && codeMs.flows > 0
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
