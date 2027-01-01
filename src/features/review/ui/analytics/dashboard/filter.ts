import type { Filter } from "../../../analytics/dashboard/model";

/** What the user chose. It stays after a reload, and ends with this run of mole-tools. */

export const TIMES = [
	{ id: "today", label: "Today", days: 1 },
	{ id: "7", label: "Last 7 days", days: 7 },
	{ id: "30", label: "Last 30 days", days: 30 },
	{ id: "90", label: "Last 90 days", days: 90 },
	{ id: "year", label: "This year", days: null },
	{ id: "all", label: "All time", days: null },
	{ id: "custom", label: "From … to …", days: null },
] as const;
export type TimeId = (typeof TIMES)[number]["id"];

export interface Chosen {
	time: TimeId;
	/** Days such as `2027-03-01`, for a custom range. Empty for no limit. */
	first: string;
	last: string;
	prs: string[] | null;
}

const START: Chosen = { time: "90", first: "", last: "", prs: null };
const KEY = "analytics-filter";

export const loadChosen = (storage: Storage): Chosen => ({
	...START,
	...JSON.parse(storage.getItem(KEY) ?? "{}"),
});
export const saveChosen = (storage: Storage, chosen: Chosen): void =>
	storage.setItem(KEY, JSON.stringify(chosen));

/** A day starts at midnight of this computer. */
const dayStart = (date: Date, moreDays = 0): string =>
	new Date(
		date.getFullYear(),
		date.getMonth(),
		date.getDate() + moreDays,
	).toISOString();

const dayOf = (day: string): Date | null => {
	const [year, month, date] = day.split("-").map(Number);
	return year && month && date ? new Date(year, month - 1, date) : null;
};

export function filterOf(
	{ time, first, last, prs }: Chosen,
	now: Date,
): Filter {
	const days = TIMES.find(({ id }) => id === time)?.days ?? null;
	if (days !== null) return { from: dayStart(now, 1 - days), to: null, prs };
	if (time === "year")
		return {
			from: new Date(now.getFullYear(), 0, 1).toISOString(),
			to: null,
			prs,
		};
	if (time === "all") return { from: null, to: null, prs };
	const [start, end] = [dayOf(first), dayOf(last)];
	return {
		from: start && dayStart(start),
		// The last day is in the range.
		to: end && dayStart(end, 1),
		prs,
	};
}

/** `acme/shop!42` of `gitlab.example.com/acme/shop!42`. */
export const shortId = (id: string): string => id.slice(id.indexOf("/") + 1);
