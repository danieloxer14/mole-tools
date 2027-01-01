import type { Share } from "./model";

/** Small numbers that the server and the page share. It has no server code. */

export const SIZES = [
	{ id: "XS", label: "1 to 50", max: 50 },
	{ id: "S", label: "51 to 200", max: 200 },
	{ id: "M", label: "201 to 500", max: 500 },
	{ id: "L", label: "501 to 1,000", max: 1_000 },
	{ id: "XL", label: "more than 1,000", max: Number.POSITIVE_INFINITY },
] as const;
export type Size = (typeof SIZES)[number]["id"];

/** Null when the size is not known, or when all changed files are ignored. */
export const sizeOf = (lines: number | null): Size | null =>
	lines ? (SIZES.find(({ max }) => lines <= max)?.id ?? null) : null;

export function median(values: readonly number[]): number | null {
	const sorted = values.toSorted((a, b) => a - b);
	const middle = sorted.length >> 1;
	const high = sorted[middle];
	if (high === undefined) return null;
	const low = sorted[sorted.length % 2 === 1 ? middle : middle - 1] ?? high;
	return (low + high) / 2;
}

export const sum = (values: readonly number[]): number =>
	values.reduce((total, value) => total + value, 0);

export const addShares = (shares: readonly Share[]): Share => ({
	part: sum(shares.map(({ part }) => part)),
	whole: sum(shares.map(({ whole }) => whole)),
});
