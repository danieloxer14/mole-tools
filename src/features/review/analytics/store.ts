import { Database } from "bun:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { defaultConfigPath } from "../../../adapters/config/loader";
import { isCompiled } from "../../../shared/is-compiled";
import {
	COMMON_FIELDS,
	columnsOf,
	EVENTS,
	type EventName,
	GROWING_FIELDS,
	tableNames,
} from "./events";
import type { CodeRange, DiffFacts } from "./facts";

/** Goes up when a version adds a table or a column. */
const SCHEMA_VERSION = 1;
/** The server stands still during this wait, so it is short. The recorder tries again. */
const BUSY_MS = 50;

const SQL_TYPES = {
	text: "TEXT",
	int: "INTEGER",
	real: "REAL",
	bool: "INTEGER",
	json: "TEXT",
} as const;

/** A run from source has its own file, so a test is never in the real data. */
export function analyticsPath(
	configPath: string = defaultConfigPath(),
	isInstalled: boolean = isCompiled(),
): string {
	return join(
		dirname(configPath),
		"analytics",
		isInstalled ? "analytics.db" : "analytics-dev.db",
	);
}

export type EventRow = {
	event: EventName;
	event_id: string;
	pr_id: string;
} & Record<string, unknown>;

/** What an event can ask about the events before it. */
export interface PastEvents {
	hasEvent(table: string, eventId: string): boolean;
	/** The code of the PR that was shown. A preview does not count. */
	openedCode(prId: string): OpenedCode;
	/** If the PR had an approval of the user. Null when nothing says it. */
	wasApproved(prId: string, before: string): boolean | null;
}

export interface OpenedCode {
	files: ReadonlySet<string>;
	ranges: readonly CodeRange[];
}

/** The SQLite file with the events of all reviews. Each call can throw. */
export class AnalyticsStore implements PastEvents {
	private readonly db: Database;

	constructor(path: string) {
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		this.db = new Database(path, { create: true, strict: true });
		try {
			chmodSync(path, 0o600);
			this.db.run(`PRAGMA busy_timeout = ${BUSY_MS}`);
			this.db.run("PRAGMA journal_mode = WAL");
			this.db.run("PRAGMA synchronous = NORMAL");
			this.addTables();
		} catch (error) {
			this.db.close();
			throw error;
		}
	}

	/** Adds what this version knows and the file does not have. It never removes anything. */
	private addTables(): void {
		const version = this.db
			.query<{ user_version: number }, []>("PRAGMA user_version")
			.get()?.user_version;
		if (version !== undefined && version >= SCHEMA_VERSION) return;
		this.db
			.transaction(() => {
				for (const table of tableNames()) {
					const columns = Object.entries(columnsOf(table)).map(
						([name, type]) => ({ name, type: SQL_TYPES[type] }),
					);
					this.db.run(
						`CREATE TABLE IF NOT EXISTS ${table} (${columns
							.map(({ name, type }) =>
								name === "event_id"
									? `${name} ${type} PRIMARY KEY`
									: `${name} ${type}`,
							)
							.join(", ")}) WITHOUT ROWID`,
					);
					const known = new Set(
						this.db
							.query<{ name: string }, []>(`PRAGMA table_info(${table})`)
							.all()
							.map(({ name }) => name),
					);
					for (const { name, type } of columns)
						if (!known.has(name))
							this.db.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
					this.db.run(
						`CREATE INDEX IF NOT EXISTS ${table}_pr ON ${table} (pr_id, at)`,
					);
				}
				this.db.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
			})
			.immediate();
	}

	/** All or nothing. */
	transaction(write: () => void): void {
		this.db.transaction(write).immediate();
	}

	/** The same event again changes only what grows. */
	insert(row: EventRow): void {
		const { table, fields } = EVENTS[row.event];
		const names = Object.keys({ ...COMMON_FIELDS, ...fields });
		const growing = names.filter((name) => GROWING_FIELDS.includes(name));
		const update = growing
			.map(
				(name) =>
					`${name} = max(coalesce(${name}, excluded.${name}), coalesce(excluded.${name}, ${name}))`,
			)
			.join(", ");
		this.db
			.query<unknown, Record<string, string | number | null>>(
				`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names
					.map((name) => `$${name}`)
					.join(", ")}) ON CONFLICT (event_id) DO ${
					update ? `UPDATE SET ${update}` : "NOTHING"
				}`,
			)
			.run(Object.fromEntries(names.map((name) => [name, toSql(row[name])])));
	}

	hasEvent(table: string, eventId: string): boolean {
		return (
			this.db
				.query(`SELECT 1 FROM ${table} WHERE event_id = ?`)
				.get(eventId) !== null
		);
	}

	openedCode(prId: string): OpenedCode {
		const rows = this.db
			.query<{ file: string; files: string | null; ranges: string }, [string]>(
				`SELECT file, files, ranges FROM view_events WHERE pr_id = ?
				AND (event = 'diff_viewed' OR view_action = 'full') AND ranges IS NOT NULL`,
			)
			.all(prId);
		return {
			files: new Set(
				rows.flatMap(({ file, files }): string[] =>
					files === null ? [file] : JSON.parse(files),
				),
			),
			ranges: rows.flatMap(({ ranges }): CodeRange[] => JSON.parse(ranges)),
		};
	}

	wasApproved(prId: string, before: string): boolean | null {
		const last = this.db
			.query<{ event: string; is_approved: number | null }, [string, string]>(
				`SELECT event, is_approved FROM pr_events WHERE pr_id = ? AND at < ?
				AND (event IN ('pr_approved', 'pr_unapproved') OR is_approved IS NOT NULL)
				ORDER BY at DESC LIMIT 1`,
			)
			.get(prId, before);
		if (!last) return null;
		return last.event === "pr_opened"
			? last.is_approved === 1
			: last.event === "pr_approved";
	}

	/** Gives an importance to the events that came before the scores. */
	addScores(prId: string, headSha: string, facts: DiffFacts): void {
		const at = [prId, headSha] as [string, string];
		for (const table of ["view_events", "done_events"]) {
			const rows = this.db
				.query<{ event_id: string; ranges: string }, [string, string]>(
					`SELECT event_id, ranges FROM ${table} WHERE pr_id = ? AND head_sha = ?
					AND importance IS NULL AND ranges IS NOT NULL`,
				)
				.all(...at);
			for (const { event_id, ranges } of rows) {
				const scored = facts.withScores(JSON.parse(ranges));
				if (scored.importance !== null)
					this.db
						.query(
							`UPDATE ${table} SET importance = ?, ranges = ? WHERE event_id = ?`,
						)
						.run(scored.importance, JSON.stringify(scored.ranges), event_id);
			}
		}
		const layers = this.db
			.query<{ event_id: string; layer_files: string }, [string, string]>(
				`SELECT event_id, layer_files FROM done_events WHERE pr_id = ? AND head_sha = ?
				AND event = 'layer_marked_done' AND important_lines IS NULL`,
			)
			.all(...at);
		for (const { event_id, layer_files } of layers) {
			const layer = facts.layer(JSON.parse(layer_files));
			this.db
				.query(
					`UPDATE done_events SET important_lines = ?, important_lines_done = ?,
					important_lines_opened = ?, important_lines_swept = ?, layer_files = ?
					WHERE event_id = ?`,
				)
				.run(
					layer.important_lines,
					layer.important_lines_done,
					layer.important_lines_opened,
					layer.important_lines_swept,
					JSON.stringify(layer.layer_files),
					event_id,
				);
		}
		const comments = this.db
			.query<
				{
					event_id: string;
					file: string;
					side: "new" | "old";
					start_line: number;
					end_line: number;
				},
				[string, string]
			>(
				`SELECT event_id, file, side, start_line, end_line FROM comment_events
				WHERE pr_id = ? AND head_sha = ? AND event = 'comment_sent' AND importance IS NULL`,
			)
			.all(...at);
		for (const { event_id, file, side, start_line, end_line } of comments)
			this.db
				.query("UPDATE comment_events SET importance = ? WHERE event_id = ?")
				.run(facts.scoreOf(file, side, start_line, end_line), event_id);
	}

	/** Puts all events in the main file, so that a copy of this one file is complete. */
	close(): void {
		try {
			this.db.run("PRAGMA wal_checkpoint(TRUNCATE)");
		} finally {
			this.db.close();
		}
	}
}

function toSql(value: unknown): string | number | null {
	if (value === undefined || value === null) return null;
	if (typeof value === "boolean") return value ? 1 : 0;
	if (typeof value === "string" || typeof value === "number") return value;
	return JSON.stringify(value);
}
