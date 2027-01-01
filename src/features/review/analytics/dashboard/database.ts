import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { EVENTS, type EventName, tableNames } from "../events";
import { generalOf, type PrHistory } from "./general";
import type { Dashboard, Filter, PrOption } from "./model";
import { reviewOf } from "./review";
import type { PrEvents, Range } from "./saved-events";
import { isIn } from "./saved-events";
import { sizeOf } from "./stats";

/** Reads, copies and clears the file of the events. Only a second process does this. */

/** The review server writes only for a moment. */
const BUSY_MS = 10_000;
const ACTIVE_PRS = tableNames()
	.map((table) => `SELECT pr_id, max(at) AS at FROM ${table} GROUP BY pr_id`)
	.join(" UNION ALL ");

export function readDashboard(path: string, filter: Filter): Dashboard {
	if (!existsSync(path))
		return {
			prs: [],
			general: generalOf([], filter),
			reviews: [],
			peers: [],
			fileBytes: 0,
		};
	const db = open(path);
	try {
		// One moment for all queries, also while the review writes.
		return db.transaction(() => ({
			...readReviews(db, filter),
			fileBytes: fileBytes(path),
		}))();
	} finally {
		db.close();
	}
}

function open(path: string): Database {
	const db = new Database(path, { readwrite: true, strict: true });
	db.run(`PRAGMA busy_timeout = ${BUSY_MS}`);
	return db;
}

const fileBytes = (path: string): number =>
	[path, `${path}-wal`].reduce(
		(size, file) => size + (existsSync(file) ? statSync(file).size : 0),
		0,
	);

function readReviews(
	db: Database,
	filter: Filter,
): Omit<Dashboard, "fileBytes"> {
	const prs = readPrs(db, filter);
	const isChosen = (id: string) => filter.prs?.includes(id) ?? true;
	const historyOf = ({ id }: PrOption): PrHistory => {
		const events = readEvents(db, id);
		return { events, review: reviewOf(id, events) };
	};
	const inRange = prs.filter(({ hasData }) => hasData);
	const chosen = inRange.filter(({ id }) => isChosen(id)).map(historyOf);
	const ended = (histories: readonly PrHistory[]) =>
		histories
			.map(({ review }) => review)
			.filter(({ endedAt }) => isIn(filter, endedAt));
	const reviews = ended(chosen);
	const only = filter.prs?.length === 1 ? reviews[0] : undefined;
	return {
		prs,
		general: generalOf(chosen, filter),
		reviews,
		peers: only
			? ended(inRange.filter(({ id }) => !isChosen(id)).map(historyOf)).filter(
					({ lines }) => sizeOf(lines) === sizeOf(only.lines),
				)
			: [],
	};
}

/** The newest one first. */
function readPrs(db: Database, range: Range): PrOption[] {
	const names = new Map(
		db
			.query<{ pr_id: string; pr_name: string }, []>(
				// SQLite takes the name from the row with the largest time.
				`SELECT pr_id, pr_name, max(at) FROM pr_events
				WHERE event = 'pr_opened' GROUP BY pr_id`,
			)
			.all()
			.map(({ pr_id, pr_name }) => [pr_id, pr_name]),
	);
	const hasEvent = tableNames().map((table) =>
		db.query<unknown, [string, string, string]>(
			`SELECT 1 FROM ${table} WHERE pr_id = ? AND at >= ? AND at < ? LIMIT 1`,
		),
	);
	return db
		.query<{ pr_id: string; at: string }, []>(
			`SELECT pr_id, max(at) AS at FROM (${ACTIVE_PRS}) GROUP BY pr_id ORDER BY at DESC`,
		)
		.all()
		.map(({ pr_id, at }) => ({
			id: pr_id,
			name: names.get(pr_id) ?? null,
			lastAt: at,
			hasData: hasEvent.some(
				(query) => query.get(pr_id, range.from ?? "", range.to ?? "9") !== null,
			),
		}));
}

function readEvents(db: Database, prId: string): PrEvents {
	const events = Object.fromEntries(
		Object.keys(EVENTS).map((name) => [name, []]),
	) as unknown as Record<EventName, { event: EventName }[]>;
	// A newer version can have events that this one does not know.
	for (const table of tableNames())
		for (const row of db
			.query<{ event: EventName }, [string]>(
				`SELECT * FROM ${table} WHERE pr_id = ? ORDER BY at`,
			)
			.all(prId))
			events[row.event]?.push(row);
	return events as unknown as PrEvents;
}

/** Deletes the events of some pull requests, or all. The text is also gone from the disk. */
export function deleteEvents(path: string, prs: Filter["prs"]): void {
	if (!existsSync(path)) return;
	const db = open(path);
	try {
		db.transaction(() => {
			for (const table of tableNames())
				if (prs === null) db.run(`DELETE FROM ${table}`);
				else
					db.run(
						`DELETE FROM ${table} WHERE pr_id IN (SELECT value FROM json_each(?))`,
						[JSON.stringify(prs)],
					);
		}).immediate();
		db.run("VACUUM");
		db.run("PRAGMA wal_checkpoint(TRUNCATE)");
	} finally {
		db.close();
	}
}

/** A copy of the file. Without names, numbers stand for pull requests, files and layers. */
export function exportEvents(
	path: string,
	target: string,
	hidesNames: boolean,
): void {
	const db = open(path);
	try {
		db.query("VACUUM INTO ?").run(target);
	} finally {
		db.close();
	}
	if (!hidesNames) return;
	const copy = open(target);
	try {
		copy.run("PRAGMA journal_mode = DELETE");
		copy.transaction(() => hideNames(copy))();
		copy.run("VACUUM");
	} finally {
		copy.close();
	}
}

/** Columns with a name, or with a list that has names in it. */
const NAMES = {
	pr_id: "PR",
	pr_name: "PR",
	file: "file",
	layer_name: "layer",
} as const;
const LISTS = ["files", "ranges", "layer_files", "tagged_files"];

function hideNames(db: Database): void {
	const known = new Map<string, string>();
	const counts = new Map<string, number>();
	const hide = (kind: string, name: string): string => {
		const key = `${kind} ${name}`;
		const hidden = known.get(key);
		if (hidden) return hidden;
		const count = (counts.get(kind) ?? 0) + 1;
		counts.set(kind, count);
		known.set(key, `${kind} ${count}`);
		return `${kind} ${count}`;
	};
	/** Each list has file names, or tuples that start with one. */
	const hideList = (list: string): string =>
		JSON.stringify(
			(JSON.parse(list) as (string | [string, ...unknown[]])[]).map((each) =>
				typeof each === "string"
					? hide("file", each)
					: [hide("file", each[0]), ...each.slice(1)],
			),
		);
	for (const table of tableNames()) {
		const columns = db
			.query<{ name: string }, []>(`PRAGMA table_info(${table})`)
			.all()
			.map(({ name }) => name)
			.filter((name) => name in NAMES || LISTS.includes(name));
		const update = db.query(
			`UPDATE ${table} SET ${columns.map((name) => `${name} = ?`).join(", ")} WHERE event_id = ?`,
		);
		for (const row of db
			.query<Record<string, string | null>, []>(
				`SELECT event_id, ${columns.join(", ")} FROM ${table}`,
			)
			.all())
			update.run(
				...columns.map((name) => {
					const value = row[name];
					if (value === null || value === undefined) return null;
					return name in NAMES
						? hide(NAMES[name as keyof typeof NAMES], value)
						: hideList(value);
				}),
				row.event_id ?? "",
			);
	}
}
