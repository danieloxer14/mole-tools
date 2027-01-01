import type {
	EventFields,
	EventName,
	FlowsView,
	Mode,
} from "../../src/features/review/analytics/events";
import type { AnalyticsStore } from "../../src/features/review/analytics/store";

/** Invented events, written as the app writes them. */

const START = Date.parse("2027-03-01T10:00:00.000Z");
/** The time of day `minutes` after the start of all invented events. */
export const at = (minutes: number): string =>
	new Date(START + Math.round(minutes * 60_000)).toISOString();

export const DAY = 24 * 60;

/** One pull request. Each event gets a time in minutes, and only the fields that matter. */
export class InventedPr {
	constructor(
		private readonly store: AnalyticsStore,
		readonly id: string,
		private readonly shift = 0,
	) {}

	add<Name extends EventName>(
		event: Name,
		minutes: number,
		fields: Partial<EventFields<Name>> & {
			mode?: Mode;
			flows_view?: FlowsView;
			visit_id?: string;
			head_sha?: string;
		} = {},
	): this {
		this.store.insert({
			head_sha: "head",
			visit_id: "visit",
			app_version: "1.0.0",
			mode: null,
			...fields,
			event,
			event_id: crypto.randomUUID(),
			at: at(this.shift + minutes),
			pr_id: this.id,
		});
		return this;
	}
}

/** Lines of one file, all with the same importance. */
export const range = (
	file: string,
	first: number,
	last: number,
	score: number | null = null,
) => [file, "new", first, last, score] as const;
