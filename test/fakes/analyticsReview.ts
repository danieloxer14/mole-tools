import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FeatureFlagStore } from "../../src/adapters/feature-flags/store";
import {
	EVENTS,
	type EventName,
	type FlowsView,
	type Mode,
} from "../../src/features/review/analytics/events";
import type { Observation } from "../../src/features/review/analytics/observations";
import { Recorder } from "../../src/features/review/analytics/recorder";
import { setupFlows } from "./flowsReview";

export type Row = Record<string, string | number | null>;

/** Reads the events of a file, in the order in which they happened. */
export function readEvents(path: string, event: EventName): Row[] {
	// Without the files beside it, SQLite cannot open it only to read.
	const db = new Database(path, { readwrite: true });
	try {
		return db
			.query<Row, [string]>(
				`SELECT * FROM ${EVENTS[event].table} WHERE event = ? ORDER BY at, event_id`,
			)
			.all(event);
	} finally {
		db.close();
	}
}

/**
 * The invented review with flows, and with the analytics on. Give it the `path` of another
 * one for a second run of the same PR.
 */
export async function setupAnalytics({
	path: ownPath,
	...options
}: Parameters<typeof setupFlows>[0] & { path?: string } = {}) {
	const dir = await mkdtemp(join(tmpdir(), "analytics-"));
	const path = ownPath ?? join(dir, "analytics", "analytics.db");
	const flags = new FeatureFlagStore(join(dir, "features.json"));
	await flags.set("flows", true);
	await flags.set("analytics", true);
	const recorder = new Recorder({
		path,
		isEnabled: async () => (await flags.read()).analytics,
		writeMs: 5,
	});
	const review = await setupFlows({
		featureFlagStore: flags,
		analytics: recorder,
		...options,
	});
	/** Each request has its own millisecond, so that the events have one order. */
	const send: typeof review.send = async (...args) => {
		await Bun.sleep(2);
		return review.send(...args);
	};
	return {
		...review,
		send,
		path,
		flags,
		recorder,
		/** What the page tells. */
		observe: (
			mode: Mode,
			observations: Partial<Observation>[] = [],
			hasFocus = true,
			flows_view: FlowsView = "single",
		) =>
			send("/api/analytics", {
				mode,
				flows_view,
				hasFocus,
				observations: observations.map((each) => ({
					id: crypto.randomUUID(),
					at: new Date().toISOString(),
					mode,
					flows_view,
					headSha: "head",
					...each,
				})),
			}),
		/** Ends the server, and gives its events. */
		async end(event: EventName): Promise<Row[]> {
			await recorder.close();
			return readEvents(path, event);
		},
		cleanUp: async () => {
			await recorder.close();
			await review.cleanUp();
			await rm(dir, { recursive: true, force: true });
		},
	};
}
