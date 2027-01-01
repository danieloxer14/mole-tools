import { expect, test } from "bun:test";
import { review, reviews } from "../../../../../test/fakes/analyticsReviews";
import {
	adviceFor,
	approvalTime,
	bySize,
	comparableSizes,
	compare,
	differencesOf,
	doneOfScore,
	doneShare,
	groupOf,
	hasMedian,
	isShort,
	itemsByMode,
	MEASURES,
	type Measure,
	measure,
	medianOf,
} from "./comparison";

const MIN = 60_000;
const START = { isFilesApart: false, hidesOwn: false };
const flows = { code: { flows: 10 * MIN } };

test("a PR is in the group that has at least 80% of its time on code", () => {
	const group = (layers: number, files: number, inFlows: number) =>
		groupOf(review(1, { code: { layers, files, flows: inFlows } }));
	expect(group(20, 0, 80)).toBe("flows");
	expect(group(21, 0, 79)).toBe("mixed");
	// Layers and Files are one side.
	expect(group(40, 40, 20)).toBe("layers");
	expect(group(40, 39, 21)).toBe("mixed");
	expect(groupOf(review(1, { hasOpenedCode: false }))).toBeNull();
});

test("a review of 20 seconds keeps its group, and has another mark", () => {
	const short = review(1, { code: { layers: 20_000 } });
	expect(groupOf(short)).toBe("layers");
	expect(isShort(short)).toBe(true);
	expect(isShort(review(2, { code: { layers: MIN } }))).toBe(false);
});

test("groups with and without Files, and without own PRs", () => {
	const all = [
		review(1),
		review(2, { code: { layers: 1, files: 2 } }),
		review(3, { ...flows, isOwn: true }),
		review(4, { hasOpenedCode: false }),
		// Nothing was approved or opened, so it is nowhere.
		review(5, { hasOpenedCode: false, approval: null }),
	];
	const counts = (choices: Partial<typeof START>) =>
		compare(all, { ...START, ...choices }).groups.map(
			({ label, reviews: own }) => `${label} ${own.length}`,
		);
	expect(counts({})).toEqual(["Layers / Files 2", "Flows 1", "Mixed 0"]);
	expect(counts({ isFilesApart: true })).toEqual([
		"Layers 1",
		"Files 1",
		"Flows 1",
		"Mixed 0",
	]);
	expect(counts({ hidesOwn: true })[1]).toBe("Flows 0");
	expect(compare(all, START).unopened.map(({ id }) => id.at(-1))).toEqual([
		"4",
	]);
});

test("says how much the number of PRs can show", () => {
	const title = (code: number, inFlows: number) =>
		adviceFor(code, inFlows).title;
	expect(title(0, 0)).toBe("No review to compare yet");
	expect(title(9, 0)).toBe("Nothing to compare yet");
	expect(title(90, 4)).toBe("Too few PRs to compare");
	expect(title(5, 90)).toBe("Early: differences can be chance");
	expect(title(20, 79)).toBe("Only large differences count");
	expect(title(80, 80)).toStartWith("Enough PRs");
});

test("says in words how the PRs of the groups differ", () => {
	const code = reviews(5, 1, { lines: 150, importantLines: 30, files: 6 });
	expect(differencesOf(code, reviews(4, 10, flows))).toBe(
		"There are too few PRs to say how the groups differ.",
	);
	expect(
		differencesOf(
			code,
			reviews(5, 10, { ...flows, lines: 225, importantLines: 45, files: 9 }),
		),
	).toContain("are similar");
	// 226 is more than 1.5 times 150. One own PR of five is not more than 20 points.
	expect(
		differencesOf(code, [
			...reviews(4, 10, { ...flows, lines: 226, importantLines: 10, files: 6 }),
			review(20, { ...flows, lines: 226, importantLines: 10, isOwn: true }),
		]),
	).toBe(
		"The groups have different PRs. Compared with Layers / Files, Flows has larger PRs (226 changed lines against 150) and fewer important lines (10 against 30). A difference in the charts can come from this, and not from the mode.",
	);
	expect(
		differencesOf(
			code,
			reviews(5, 10, {
				lines: 150,
				importantLines: 30,
				files: 6,
				isOwn: true,
			}),
		),
	).toContain("more PRs of your own (100% against 0%)");
});

test("no text says that a mode is better", () => {
	const texts = [
		...[0, 3, 10, 40, 90].map((count) => adviceFor(count, count)),
	].flatMap(({ title, text }) => [title, text]);
	texts.push(
		differencesOf(reviews(5, 1), reviews(5, 9, { ...flows, lines: 900 })),
		...MEASURES.flatMap(({ label, hint }) => [label, hint]),
	);
	for (const text of texts)
		expect(text).not.toMatch(/better|faster|safer|wins/i);
});

test("puts each PR in the row of its size", () => {
	const { groups } = compare(
		[
			review(1, { lines: 50 }),
			review(2, { lines: 51 }),
			review(3, { lines: 1_001, ...flows }),
			// The size is not known, or all files are ignored.
			review(4, { lines: null }),
			review(5, { lines: 0 }),
			// Not approved, and your own.
			review(6, { approvalMs: null }),
			review(7, { isOwn: true }),
		],
		START,
	);
	expect(
		bySize(groups, approvalTime).flatMap(({ size, groups: own }) =>
			own.flatMap(({ group, points }) =>
				points.map(({ review: { id } }) => `${size} ${group.id} ${id.at(-1)}`),
			),
		),
	).toEqual(["XS layers 1", "S layers 2", "XL flows 3"]);
});

test("only a size with a median on both sides can be compared", () => {
	const rows = (code: number, inFlows: number) =>
		bySize(
			compare([...reviews(code, 1), ...reviews(inFlows, 20, flows)], START)
				.groups,
			approvalTime,
		);
	expect(comparableSizes(rows(5, 5))).toEqual(["S"]);
	expect(comparableSizes(rows(9, 4))).toEqual([]);
});

test("the part of the lines that are done is never more than all", () => {
	expect(doneShare(review(1))).toBe(0.8);
	expect(doneShare(review(1, { doneLines: 130 }))).toBe(1);
	expect(doneShare(review(1, { lines: 0 }))).toBeNull();
	expect(
		doneOfScore([review(1), review(2), review(3, { scores: null })], 4),
	).toEqual({ part: 40, whole: 60 });
});

test("items are in the mode of their mark, also in a mixed PR", () => {
	const item = { name: "a.ts", lines: 10, ms: 1_000 };
	const mixed = review(1, {
		items: [
			{ ...item, mode: "layers" },
			{ ...item, mode: "files" },
			{ ...item, mode: "flows" },
			// Marked without opening it, and a file with no changed lines.
			{ ...item, mode: "flows", ms: 0 },
			{ ...item, mode: "flows", lines: 0 },
		],
	});
	const counts = (isFilesApart: boolean) =>
		itemsByMode([mixed], isFilesApart).map(({ items }) => items.length);
	expect(counts(false)).toEqual([2, 1]);
	expect(counts(true)).toEqual([1, 1, 1]);
	// Many items of four PRs are still four PRs.
	const of = (count: number) =>
		[...reviews(count, 1), ...reviews(count, 1)].map((each) => ({
			review: each,
		}));
	expect([hasMedian(of(4)), hasMedian(of(5))]).toEqual([false, true]);
});

const named = (id: string) =>
	MEASURES.find((each) => each.id === id) as Measure;

test("quality is about all PRs of a group together", () => {
	const two = [
		review(1),
		review(2, {
			importantLines: 160,
			important: { done: 20, neverOpened: 0, onlyPreview: 0, swept: 0 },
			lines: 300,
			comments: 0,
			approval: null,
			understanding: 1,
			commentsInRemote: null,
		}),
	];
	// 30 of 40, and 20 of 160. The middle of 75% and 12.5% would be 44%.
	expect(measure(named("important-done"), two)).toEqual({
		value: 0.25,
		share: { part: 50, whole: 200 },
		prs: 2,
	});
	expect(medianOf(named("important-done"), two)).toBe(0.4375);
	// 2 comments on 400 lines.
	expect(measure(named("comments"), two).value).toBe(0.005);
	expect(measure(named("taken-back"), two)).toMatchObject({
		value: 0,
		prs: 1,
	});
	expect(measure(named("remote-comments"), two)).toMatchObject({
		value: 0,
		prs: 1,
	});
	expect(measure(named("understanding"), two).value).toBe(2.5);
	// Only Flows has previews. 2 of the 5 lines that were never opened.
	expect(measure(named("only-preview"), two).value).toBeNull();
	const mixed = review(3, { code: { layers: 1, flows: 1 } });
	expect(measure(named("only-preview"), [...two, mixed]).share).toEqual({
		part: 2,
		whole: 5,
	});
	// Nothing was missed, so there is nothing that a preview could show.
	const complete = review(4, {
		code: { flows: 1 },
		important: { done: 40, neverOpened: 0, onlyPreview: 0, swept: 0 },
	});
	expect(measure(named("only-preview"), [complete])).toMatchObject({
		value: null,
		prs: 1,
	});
	expect(measure(named("important-done"), []).value).toBeNull();
});
