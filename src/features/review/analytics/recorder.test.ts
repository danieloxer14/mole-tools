import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readEvents } from "../../../../test/fakes/analyticsReview";
import {
	initializeLogger,
	MemoryLogSink,
	resetLogger,
} from "../../../core/logger";
import { Recorder } from "./recorder";
import { AnalyticsStore, analyticsPath, type EventRow } from "./store";

let dir = "";
let path = "";
const logs = new MemoryLogSink();
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "analytics-"));
	path = join(dir, "analytics", "analytics.db");
	logs.events.length = 0;
	await initializeLogger({ sink: logs });
});
afterEach(async () => {
	resetLogger();
	await rm(dir, { recursive: true, force: true });
});

const on = async () => true;
const record = (isEnabled: () => Promise<boolean> = on) =>
	new Recorder({ path, isEnabled, writeMs: 1 });
const row = (id: string, fields: Record<string, unknown> = {}): EventRow => ({
	event: "chat_toggled",
	event_id: id,
	at: `2027-01-01T00:00:00.${id.padStart(3, "0")}Z`,
	pr_id: "gitlab.example.com/acme/shop!1",
	...fields,
});
const until = async (isReady: () => boolean) => {
	const end = Date.now() + 3_000;
	while (!isReady()) {
		if (Date.now() > end) throw new Error("It took too long");
		await Bun.sleep(2);
	}
};

test("saves values of each type, and one ID only once", async () => {
	const recorder = record();
	recorder.add(() => row("1", { is_open: true, chat_id: null, cause: "tag" }));
	recorder.add(() => row("1", { is_open: false }));
	recorder.add(() => null);
	await recorder.close();
	expect(readEvents(path, "chat_toggled")).toEqual([
		expect.objectContaining({
			event_id: "1",
			is_open: 1,
			chat_id: null,
			cause: "tag",
		}),
	]);
	expect((await stat(path)).mode & 0o777).toBe(0o600);
});

test("an event that goes on keeps its largest values", async () => {
	const recorder = record();
	const time = (active_ms: number, scroll_share: number | null) =>
		recorder.add(() => ({
			...row("1", { place: "diff", active_ms, scroll_share }),
			event: "time_spent",
		}));
	time(1_000, null);
	time(15_000, 0.5);
	// A request that comes late.
	time(2_000, null);
	await recorder.close();
	expect(readEvents(path, "time_spent")).toMatchObject([
		{ active_ms: 15_000, scroll_share: 0.5 },
	]);
});

test("makes no file while it is off, and no event", async () => {
	const recorder = record(async () => false);
	let made = 0;
	recorder.add(() => {
		made++;
		return row("1");
	});
	recorder.later(async () => {
		made++;
	});
	await Bun.sleep(20);
	await recorder.close();
	expect(made).toBe(0);
	expect(existsSync(join(dir, "analytics"))).toBe(false);
});

test("a file that cannot be opened turns it off, with one line in the log", async () => {
	await Bun.write(join(dir, "analytics"), "This is a file, and no folder");
	const recorder = record();
	recorder.add(() => row("1"));
	await until(() => logs.events.length > 0);
	recorder.add(() => row("2"));
	await recorder.close();
	expect(
		logs.events.filter(({ event }) => event === "review.analytics.off"),
	).toHaveLength(1);
});

test("a file that is no database turns it off, and stays", async () => {
	await mkdir(join(dir, "analytics"));
	await Bun.write(
		path,
		"No database, but a text that is long enough ".repeat(99),
	);
	const recorder = record();
	recorder.add(() => row("1"));
	await recorder.close();
	expect(await Bun.file(path).text()).toStartWith("No database");
	expect(logs.events.map(({ event }) => event)).toContain(
		"review.analytics.off",
	);
});

test("waits for a locked database, and blocks the server only for a moment", async () => {
	const recorder = record();
	recorder.add(() => row("1"));
	await until(() => existsSync(path));
	await Bun.sleep(20);
	const other = new Database(path);
	other.run("BEGIN EXCLUSIVE");
	recorder.add(() => row("2"));
	let longest = 0;
	for (let last = performance.now(), i = 0; i < 40; i++) {
		await Bun.sleep(5);
		longest = Math.max(longest, performance.now() - last);
		last = performance.now();
	}
	expect(longest).toBeLessThan(300);
	other.run("COMMIT");
	other.close();
	await until(() => readEvents(path, "chat_toggled").length === 2);
	await recorder.close();
});

test("ends soon when the database stays locked", async () => {
	new AnalyticsStore(path).close();
	const other = new Database(path);
	other.run("BEGIN EXCLUSIVE");
	const recorder = record();
	recorder.add(() => row("1"));
	const start = performance.now();
	await recorder.close();
	expect(performance.now() - start).toBeLessThan(1_000);
	other.close();
	await Bun.sleep(1);
	expect(logs.events.at(-1)).toMatchObject({
		event: "review.analytics.lost",
		data: { events: 1 },
	});
});

test("a disk that is full loses nothing until it stops trying", async () => {
	const recorder = record();
	recorder.add(() => row("1"));
	await until(() => existsSync(path));
	await Bun.sleep(20);
	let isFull = true;
	let tries = 0;
	recorder.add(() => {
		tries++;
		if (isFull)
			throw Object.assign(new Error("disk is full"), { code: "SQLITE_FULL" });
		return row("2");
	});
	await until(() => tries === 2);
	isFull = false;
	await until(() => readEvents(path, "chat_toggled").length === 2);

	isFull = true;
	recorder.add(() => {
		throw Object.assign(new Error("disk is full"), { code: "SQLITE_FULL" });
	});
	await until(() =>
		logs.events.some(({ event }) => event === "review.analytics.off"),
	);
	await recorder.close();
	expect(readEvents(path, "chat_toggled")).toHaveLength(2);
});

test("one wrong event does not take the others away", async () => {
	const recorder = record();
	recorder.add(() => row("1"));
	recorder.add(() => {
		throw new Error("a fault of the app");
	});
	recorder.later(() => Promise.reject(new Error("no flows")));
	recorder.add(() => row("3"));
	await recorder.close();
	expect(readEvents(path, "chat_toggled")).toHaveLength(2);
});

test("one file has all events after the end", async () => {
	const recorder = record();
	recorder.add(() => row("1"));
	await recorder.close();
	const copy = join(dir, "copy.db");
	await Bun.write(copy, Bun.file(path));
	expect(readEvents(copy, "chat_toggled")).toHaveLength(1);
});

test("keeps the newest events when it cannot write for long", async () => {
	new AnalyticsStore(path).close();
	const other = new Database(path);
	other.run("BEGIN EXCLUSIVE");
	const recorder = record();
	for (let id = 0; id < 1_200; id++) recorder.add(() => row(`${id}`));
	other.run("COMMIT");
	other.close();
	await recorder.close();
	const ids = readEvents(path, "chat_toggled").map(({ event_id }) =>
		Number(event_id),
	);
	expect(ids).toHaveLength(1_000);
	expect(Math.min(...ids)).toBe(200);
});

test("several processes write at the same time", async () => {
	const script = join(dir, "writer.ts");
	await Bun.write(
		script,
		`import { Recorder } from ${JSON.stringify(join(import.meta.dir, "recorder.ts"))};
		const recorder = new Recorder({ path: process.argv[2], isEnabled: async () => true, writeMs: 1 });
		for (let i = 0; i < 200; i++) {
			recorder.add(() => ({ event: "chat_toggled", event_id: process.argv[3] + i, at: "", pr_id: "p" }));
			if (i % 20 === 0) await Bun.sleep(1);
		}
		await recorder.close();`,
	);
	const writers = ["a", "b", "c", "d"].map((name) =>
		Bun.spawn([process.execPath, script, path, name], { stderr: "inherit" }),
	);
	await Promise.all(writers.map(({ exited }) => exited));
	expect(readEvents(path, "chat_toggled")).toHaveLength(800);
});

test("adds tables and columns to an older file, and keeps its events", async () => {
	await mkdir(join(dir, "analytics"));
	const old = new Database(path, { create: true });
	old.run(
		"CREATE TABLE chat_events (event_id TEXT PRIMARY KEY, event TEXT, at TEXT, pr_id TEXT, is_open INTEGER) WITHOUT ROWID",
	);
	old.run("INSERT INTO chat_events VALUES ('0', 'chat_toggled', '', 'p', 1)");
	old.close();
	const recorder = record();
	recorder.add(() => row("1", { cause: "tag" }));
	await recorder.close();
	expect(readEvents(path, "chat_toggled")).toMatchObject([
		{ event_id: "0", is_open: 1, cause: null },
		{ event_id: "1", cause: "tag" },
	]);
});

test("writes to the file of a newer version, and does not change its tables", async () => {
	new AnalyticsStore(path).close();
	const newer = new Database(path);
	newer.run("ALTER TABLE chat_events ADD COLUMN from_the_future TEXT");
	newer.run("PRAGMA user_version = 99");
	newer.close();
	const recorder = record();
	recorder.add(() => row("1"));
	await recorder.close();
	expect(readEvents(path, "chat_toggled")).toMatchObject([
		{ event_id: "1", from_the_future: null },
	]);
	const after = new Database(path);
	expect(after.query("PRAGMA user_version").get()).toEqual({
		user_version: 99,
	});
	after.close();
});

test("a run from source has its own file", () => {
	const config = "/home/me/.config/mole-tools/config.json";
	expect(analyticsPath(config)).toBe(
		"/home/me/.config/mole-tools/analytics/analytics-dev.db",
	);
	expect(analyticsPath(config, true)).toBe(
		"/home/me/.config/mole-tools/analytics/analytics.db",
	);
});
