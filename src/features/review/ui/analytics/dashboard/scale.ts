/** Puts values on an axis. All shares are from 0 to 1. */

export interface Scale {
	shareOf: (value: number) => number;
	ticks: { value: number; label: string }[];
}

const MAX_TICKS = 6;
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Each step is about two times the last one. */
export const TIME_STEPS = [
	1 * SECOND,
	2 * SECOND,
	5 * SECOND,
	10 * SECOND,
	30 * SECOND,
	1 * MINUTE,
	2 * MINUTE,
	5 * MINUTE,
	10 * MINUTE,
	20 * MINUTE,
	40 * MINUTE,
	1.5 * HOUR,
	3 * HOUR,
	6 * HOUR,
	12 * HOUR,
	24 * HOUR,
	48 * HOUR,
	96 * HOUR,
];
export const PLAIN_STEPS = Array.from(
	{ length: 21 },
	(_, index) => ([1, 2, 5][index % 3] ?? 1) * 10 ** Math.floor(index / 3),
);

const clamp = (share: number) => Math.min(Math.max(share, 0), 1);

/** Times differ by a factor, so a step on this axis is a factor too. */
export function factorScale(
	values: readonly number[],
	steps: readonly number[],
	format: (value: number) => string,
): Scale {
	const least = Math.min(...values);
	const most = Math.max(...values);
	let first = Math.max(
		steps.findLastIndex((step) => step <= least),
		0,
	);
	let last = steps.findIndex((step) => step >= most);
	if (last === -1) last = steps.length - 1;
	if (first === last) {
		first = Math.max(first - 1, 0);
		last = Math.min(last + 1, steps.length - 1);
	}
	const low = Math.log(steps[first] ?? 1);
	const width = Math.log(steps[last] ?? 1) - low;
	const shareOf = (value: number) =>
		clamp((Math.log(Math.max(value, Number.MIN_VALUE)) - low) / width);
	const every = Math.ceil((last - first + 1) / MAX_TICKS);
	return {
		shareOf,
		ticks: steps
			.slice(first, last + 1)
			.filter((_, index) => index % every === 0)
			.map((value) => ({ value, label: format(value) })),
	};
}

/** Starts at 0, or at `least`. */
export function evenScale(
	most: number,
	format: (value: number) => string,
	least = 0,
): Scale {
	const width = Math.max(most - least, 1e-9);
	const power = 10 ** Math.floor(Math.log10(width / (MAX_TICKS - 1)));
	const step =
		[1, 2, 5, 10]
			.map((factor) => factor * power)
			.find((each) => width / each <= MAX_TICKS - 1) ?? width;
	const end = least + Math.ceil(width / step - 1e-9) * step;
	return {
		shareOf: (value) => clamp((value - least) / (end - least)),
		ticks: Array.from(
			{ length: Math.round((end - least) / step) + 1 },
			(_, index) => {
				const value = least + index * step;
				return { value, label: format(value) };
			},
		),
	};
}

export interface Bin<Value> {
	/** The middle of the bin. */
	share: number;
	values: Value[];
}

/** Puts what is near each other in one bin. */
export function binsOf<Value>(
	values: readonly Value[],
	shareOf: (value: Value) => number,
	count: number,
): Bin<Value>[] {
	const bins = Map.groupBy(values, (value) =>
		Math.min(Math.floor(shareOf(value) * count), count - 1),
	);
	return [...bins]
		.toSorted(([a], [b]) => a - b)
		.map(([index, own]) => ({ share: (index + 0.5) / count, values: own }));
}
