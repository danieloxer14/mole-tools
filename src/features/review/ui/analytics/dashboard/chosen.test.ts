import { beforeEach, expect, test } from "bun:test";
import { type Chosen, filterOf, loadChosen, saveChosen } from "./filter";
import { formatPerLine, formatTime } from "./format";
import {
	binsOf,
	evenScale,
	factorScale,
	PLAIN_STEPS,
	TIME_STEPS,
} from "./scale";

beforeEach(() => sessionStorage.clear());

const chosen = (change: Partial<Chosen>): Chosen => ({
	time: "90",
	first: "",
	last: "",
	prs: null,
	...change,
});
const local = (month: number, day: number) =>
	new Date(2027, month - 1, day).toISOString();
const NOW = new Date(2027, 2, 10, 15, 30);

test("a range has full days of this computer", () => {
	const range = (change: Partial<Chosen>) => {
		const { from, to } = filterOf(chosen(change), NOW);
		return [from, to];
	};
	expect(range({ time: "today" })).toEqual([local(3, 10), null]);
	// With today.
	expect(range({ time: "7" })).toEqual([local(3, 4), null]);
	expect(range({ time: "year" })).toEqual([local(1, 1), null]);
	expect(range({ time: "all" })).toEqual([null, null]);
	expect(
		range({ time: "custom", first: "2027-02-01", last: "2027-02-28" }),
	).toEqual([local(2, 1), local(3, 1)]);
	expect(range({ time: "custom" })).toEqual([null, null]);
});

test("the choice stays after a reload", () => {
	expect(loadChosen(sessionStorage)).toEqual(chosen({}));
	saveChosen(sessionStorage, chosen({ time: "7", prs: ["a"] }));
	expect(loadChosen(sessionStorage)).toEqual(chosen({ time: "7", prs: ["a"] }));
});

test("an axis has all values, also one alone", () => {
	const minute = 60_000;
	const scale = factorScale([3 * minute, 15 * minute], TIME_STEPS, formatTime);
	expect(scale.ticks.map(({ label }) => label)).toEqual([
		"2 min",
		"5 min",
		"10 min",
		"20 min",
	]);
	expect([2, 20].map((value) => scale.shareOf(value * minute))).toEqual([0, 1]);
	// Twice as long is always the same step.
	const [a = 0, b = 0, c = 0] = [5, 10, 20].map((value) =>
		scale.shareOf(value * minute),
	);
	expect(b - a).toBeCloseTo(c - b);
	const alone = factorScale([5], PLAIN_STEPS, String);
	expect(alone.shareOf(5)).toBeGreaterThan(0);
	expect(alone.shareOf(5)).toBeLessThan(1);
	expect(evenScale(7, String).ticks.map(({ value }) => value)).toEqual([
		0, 2, 4, 6, 8,
	]);
	expect(evenScale(5, String, 1).ticks.map(({ value }) => value)).toEqual([
		1, 2, 3, 4, 5,
	]);
});

test("no value is lost in the bins", () => {
	const bins = binsOf([0, 0.01, 0.5, 1], (value) => value, 4);
	expect(bins.map(({ values }) => values)).toEqual([[0, 0.01], [0.5], [1]]);
});

test("writes times as people say them", () => {
	expect(
		[0, 59_400, 59_600, 90_000, 9.96 * 60_000, 60 * 60_000, 135 * 60_000].map(
			formatTime,
		),
	).toEqual(["0 s", "59 s", "1 min", "1.5 min", "10 min", "1 h", "2 h 15 min"]);
	expect([240, 2_450, 90_000].map(formatPerLine)).toEqual([
		"0.2 s",
		"2.5 s",
		"1.5 min",
	]);
});
