import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	at,
	DAY,
	InventedPr,
	range,
} from "../../../../../test/fakes/analyticsEvents";
import type { FlowsView, OpenedBy } from "../events";
import { AnalyticsStore } from "../store";
import { deleteEvents, exportEvents, readDashboard } from "./database";
import type { Filter } from "./model";

/** Each expected number is worked out by hand from the events above it. */

let dir: string;
let path: string;
let store: AnalyticsStore;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "dashboard-"));
	path = join(dir, "analytics.db");
	store = new AnalyticsStore(path);
});
afterEach(async () => {
	store.close();
	await rm(dir, { recursive: true, force: true });
});

const MIN = 60_000;
const ALL: Filter = { from: null, to: null, prs: null };
const read = (filter: Partial<Filter> = {}) =>
	readDashboard(path, { ...ALL, ...filter });
const only = <Each>(list: readonly Each[]): Each => {
	expect(list).toHaveLength(1);
	return list[0] as Each;
};
const pr = (number: number, shift = 0) =>
	new InventedPr(store, `gitlab.example.com/acme/shop!${number}`, shift);

const A = { file: "a.ts", changed_lines: 40, importance: 5 };
const B = { file: "b.ts", changed_lines: 30, importance: 4 };
const C = { file: "c.ts", changed_lines: 10, importance: 2 };

/** 100 lines in Layers, approved after 14 minutes. */
const layersPr = (number = 1, shift = 0) =>
	pr(number, shift)
		.add("pr_opened", 0, {
			pr_name: "Add a cart",
			changed_lines: 100,
			changed_files: 4,
			is_own: false,
			is_approved: false,
		})
		.add("importance_generated", 1, {
			status: "ready",
			duration_ms: MIN,
			lines_low: 60,
			lines_high: 30,
			lines_critical: 10,
		})
		.add("time_spent", 0, {
			mode: "overview",
			place: "overview",
			active_ms: 2 * MIN,
		})
		.add("time_spent", 2, {
			mode: "layers",
			place: "diff",
			file: "a.ts",
			active_ms: 5 * MIN,
			scroll_share: 1,
		})
		.add("diff_viewed", 2.02, {
			mode: "layers",
			...A,
			ranges: [range("a.ts", 1, 30, 2), range("a.ts", 31, 40, 5)],
		})
		.add("file_marked_done", 7, {
			mode: "layers",
			...A,
			is_done: true,
			was_opened: true,
			ranges: [range("a.ts", 1, 30, 2), range("a.ts", 31, 40, 5)],
		})
		.add("time_spent", 7, {
			mode: "layers",
			place: "diff",
			file: "b.ts",
			active_ms: 2 * MIN,
			scroll_share: 0.5,
		})
		.add("diff_viewed", 7.02, {
			mode: "layers",
			...B,
			ranges: [range("b.ts", 1, 30, 4)],
		})
		.add("file_marked_done", 7.5, { mode: "layers", ...A, is_done: false })
		.add("file_marked_done", 8, {
			mode: "layers",
			...A,
			is_done: true,
			was_opened: true,
			ranges: [range("a.ts", 1, 30, 2), range("a.ts", 31, 40, 5)],
		})
		.add("time_spent", 9, { mode: "layers", place: "chat", active_ms: 3 * MIN })
		.add("chat_message_sent", 10, { chat_id: "c1" })
		.add("chat_message_sent", 11, { chat_id: "c1" })
		.add("chat_message_received", 11, { chat_id: "c1", status: "complete" })
		.add("chat_message_received", 11.5, { chat_id: "c1", status: "failed" })
		.add("file_marked_done", 12, {
			mode: "layers",
			...B,
			is_done: true,
			was_opened: true,
			ranges: [range("b.ts", 1, 30, 4)],
		})
		.add("comment_opened", 12, { draft_id: "d1" })
		.add("comment_from_chat_ended", 12.1, { draft_id: "d1", status: "ok" })
		.add("comment_sent", 12.2, { draft_id: "d1", importance: 4 })
		.add("comment_opened", 12.3, { draft_id: "d2" })
		.add("comment_sent", 12.4, { draft_id: "d2", importance: 2 })
		.add("time_spent", 12.5, {
			mode: "layers",
			place: "diff",
			file: "b.ts",
			active_ms: 3 * MIN,
		})
		.add("file_marked_done", 12.6, {
			mode: "layers",
			...C,
			is_done: true,
			was_opened: false,
			ranges: [range("c.ts", 1, 10, 2)],
		})
		.add("pr_approved", 14, {
			mode: "layers",
			source: "app",
			changed_lines: 100,
			changed_files: 4,
			comments_in_remote: 2,
			is_own: false,
		});

test("one review in Layers", () => {
	layersPr().add("review_rated", 14.5, { understanding: 4 });
	const review = only(read().reviews);
	expect(review).toMatchObject({
		name: "Add a cart",
		endedAt: at(14),
		approval: "app",
		hasOpenedCode: true,
		lines: 100,
		files: 4,
		isOwn: false,
		importantLines: 40,
		firstMode: "layers",
		overviewMs: 2 * MIN,
		// a 5, b 2, chat 3, and the last visit only until the approval: 1.5.
		approvalMs: 11.5 * MIN,
		clockMs: 11.98 * MIN,
		codeMs: { layers: 8.5 * MIN, files: 0, flows: 0 },
		doneLines: 80,
		openedLines: 70,
		doneByScore: { 0: 0, 1: 0, 2: 40, 3: 0, 4: 30, 5: 10 },
		important: { done: 40, neverOpened: 0, onlyPreview: 0, swept: 0 },
		doneUnopened: { part: 1, whole: 3 },
		// Nobody knows how far c.ts was seen.
		doneBeforeEnd: { part: 1, whole: 2 },
		openedAgain: { part: 0, whole: 3 },
		takenAway: { part: 1, whole: 3 },
		chats: 1,
		messages: 2,
		comments: 2,
		importantComments: { part: 1, whole: 2 },
		commentsInRemote: 2,
		understanding: 4,
	});
	expect(review.items).toEqual([
		{ mode: "layers", name: "a.ts", lines: 40, ms: 5 * MIN },
		// The second visit came after the mark.
		{ mode: "layers", name: "b.ts", lines: 30, ms: 2 * MIN },
		{ mode: "layers", name: "c.ts", lines: 10, ms: 0 },
	]);
});

const S1 = { build_id: "b", step_id: "s1", file: "a.ts", files: ["a.ts"] };
const S2 = { build_id: "b", step_id: "s2", file: "b.ts", files: ["b.ts"] };
const CRITICAL = [range("b.ts", 1, 20, 5)];

/** 300 lines in Flows, with a wait, a preview and a look at Code. No approval. */
const flowsPr = (shift = 0) =>
	pr(2, shift)
		.add("pr_opened", 0, {
			pr_name: "Remove an item",
			changed_lines: 200,
			changed_files: 7,
			is_own: true,
		})
		.add("pr_synced", 1, { changed_lines: 300, changed_files: 9 })
		.add("importance_generated", 1, {
			status: "ready",
			duration_ms: 3 * MIN,
			lines_moderate: 280,
			lines_critical: 20,
		})
		.add("time_spent", 1, {
			mode: "flows",
			place: "waiting",
			active_ms: 4 * MIN,
		})
		.add("flows_generated", 5, { status: "ready", duration_ms: 4 * MIN })
		.add("flows_generated", 5.1, { status: "failed", duration_ms: MIN })
		.add("time_spent", 6, {
			mode: "flows",
			place: "diff",
			...S1,
			active_ms: 2 * MIN,
			// The step and an open test.
			shown_lines: 25,
			scroll_share: 1,
		})
		.add("section_viewed", 6.02, {
			mode: "flows",
			...S1,
			view_action: "full",
			ranges: [range("a.ts", 1, 10, 3)],
		})
		.add("section_viewed", 7, {
			mode: "flows",
			...S2,
			view_action: "cardHover",
			ranges: CRITICAL,
		})
		.add("section_marked_done", 8, {
			mode: "flows",
			...S1,
			is_done: true,
			was_opened: true,
			changed_lines: 10,
			ranges: [range("a.ts", 1, 10, 3)],
		})
		// The last step of the file also marks the file.
		.add("file_marked_done", 8, {
			mode: "flows",
			file: "a.ts",
			is_done: true,
			was_opened: true,
			ranges: [range("a.ts", 1, 10, 3)],
		})
		.add("time_spent", 8, { mode: "flows", place: "graph", active_ms: MIN })
		.add("section_viewed", 9, {
			mode: "flows",
			...S1,
			view_action: "full",
			ranges: [range("a.ts", 1, 10, 3)],
		})
		.add("time_spent", 10, {
			mode: "files",
			place: "diff",
			file: "c.ts",
			active_ms: MIN / 2,
		});

test("one review in Flows, with no approval", () => {
	flowsPr();
	expect(only(read().reviews)).toMatchObject({
		endedAt: at(10),
		approval: null,
		// After the sync.
		lines: 300,
		files: 9,
		isOwn: true,
		firstMode: "flows",
		approvalMs: null,
		codeMs: { layers: 0, files: MIN / 2, flows: 3 * MIN },
		// The step and its file have the same lines.
		doneLines: 10,
		important: { done: 0, neverOpened: 20, onlyPreview: 20, swept: 0 },
		openedAgain: { part: 1, whole: 1 },
		items: [{ mode: "flows", name: "a.ts", lines: 25, ms: 2 * MIN }],
	});
});

/** Each opening is one minute, and its view comes after one second. */
function openings(
	target: InventedPr,
	start: number,
	mode: "flows" | "layers",
	...opened: [
		name: string,
		opened_by?: OpenedBy,
		more?: { visit_id?: string; flows_view?: FlowsView },
	][]
) {
	opened.forEach(([name, opened_by, more = {}], index) => {
		const about =
			mode === "flows"
				? { build_id: "b", step_id: name, file: `${name}.ts` }
				: { file: name };
		const common = { mode, ...about, ...more };
		target
			.add("time_spent", start + index, {
				...common,
				place: "diff",
				active_ms: MIN,
			})
			.add(
				mode === "flows" ? "section_viewed" : "diff_viewed",
				start + index + 1 / 60,
				{
					...common,
					...(mode === "flows" && { view_action: "full", opened_by }),
				},
			);
	});
	return target;
}

test("code that was opened again in Flows, with looks and Back apart", () => {
	const run = pr(1).add("pr_opened", 0, { changed_lines: 10 });
	openings(
		run,
		1,
		"flows",
		["s1", "start"],
		["s2", "next"],
		// A look at new code is no repeat, and the way back is one.
		["s3", "link"],
		["s2", "back"],
		["s3", "next"],
		["s1", "link"],
		// The next flow has s2 and s3 again.
		["s2", "tab"],
		["s3", "next"],
	);
	// An open test comes again with its step.
	run.add("section_viewed", 8.5, {
		mode: "flows",
		build_id: "b",
		step_id: "t1",
		view_action: "full",
		opened_by: "test",
	});
	expect(only(read().reviews).repeats).toEqual({
		opens: 8,
		again: 3,
		looks: 2,
		ms: 8 * MIN,
		againMs: 3 * MIN,
		looksMs: 2 * MIN,
	});
});

test("code that was opened again in Code, and not by a new run or new commits", () => {
	const run = pr(1).add("pr_opened", 0, { changed_lines: 10 });
	openings(run, 1, "layers", ["a.ts"], ["b.ts"], ["a.ts"]);
	openings(
		run,
		10,
		"layers",
		["b.ts", undefined, { visit_id: "next day" }],
		["a.ts", undefined, { visit_id: "next day" }],
	);
	run.add("diff_viewed", 20, { mode: "layers", ...A, head_sha: "new" });
	expect(only(read().reviews).repeats).toEqual({
		opens: 6,
		again: 2,
		looks: 0,
		ms: 5 * MIN,
		againMs: 2 * MIN,
		looksMs: 0,
	});
});

test("a visit that a chat splits, or that ends after the approval", () => {
	const run = pr(1).add("pr_opened", 0, { changed_lines: 10 });
	openings(run, 1, "flows", ["s1", "start"], ["s2", "next"], ["s1", "stop"]);
	const s1 = { mode: "flows", build_id: "b", step_id: "s1" } as const;
	run
		.add("time_spent", 4, { mode: "flows", place: "chat", active_ms: MIN })
		// No new view, because the same step was there before the chat.
		.add("time_spent", 5, { ...s1, place: "diff", active_ms: 3 * MIN })
		.add("pr_approved", 6, { source: "app", mode: "flows", changed_lines: 10 });
	expect(only(read().reviews).repeats).toMatchObject({
		opens: 3,
		again: 1,
		ms: 4 * MIN,
		againMs: 2 * MIN,
	});
});

test("the two views of Flows have their own time and items", () => {
	const run = pr(1).add("pr_opened", 0, { changed_lines: 10 });
	openings(
		run,
		1,
		"flows",
		["s1", "start", { flows_view: "single" }],
		["s2", "start", { flows_view: "grouped" }],
		["s3", "next", { flows_view: "grouped" }],
	);
	run
		.add("time_spent", 4, {
			mode: "flows",
			flows_view: "grouped",
			place: "graph",
			active_ms: MIN,
		})
		.add("section_marked_done", 5, {
			mode: "flows",
			flows_view: "grouped",
			build_id: "b",
			step_id: "s3",
			file: "s3.ts",
			changed_lines: 4,
			is_done: true,
		});
	expect(only(read().reviews)).toMatchObject({
		firstMode: "flows",
		modeChanges: 0,
		codeMs: { layers: 0, files: 0, flows: MIN, grouped: 3 * MIN },
		items: [{ mode: "grouped", name: "s3.ts", lines: 4, ms: MIN }],
	});
});

test("the general numbers of both", () => {
	layersPr();
	flowsPr(DAY);
	const { general } = read();
	expect(general).toMatchObject({
		reviewed: 2,
		approved: 1,
		approvedInRemote: 0,
		doneLines: 90,
		openedLines: 80,
		doneFiles: 4,
		openedFiles: 3,
		doneByScore: { 0: 0, 1: 0, 2: 40, 3: 10, 4: 30, 5: 10 },
		allByScore: { 0: 0, 1: 0, 2: 60, 3: 280, 4: 30, 5: 30 },
		prsWithoutScores: 0,
		overviewMs: [2 * MIN],
		onePagerMs: [],
		// The newest PR is first: 2 + 1 + 0.5 without the wait, and 2 + 5 + 2 + 3 + 3.
		reviewMs: [3.5 * MIN, 15 * MIN],
		chatMs: 3 * MIN,
		waitingMs: 4 * MIN,
		comments: { sent: 2, opened: 2, fromChat: 1 },
		chats: 1,
		messages: 2,
		answers: 1,
		remote: { opened: 0, approved: 0, comments: 2 },
	});
	expect(general.fileMs).toEqual({
		layers: [5 * MIN, 5 * MIN],
		files: [MIN / 2],
		both: [MIN / 2, 5 * MIN, 5 * MIN],
	});
	expect(general.runs.flows).toEqual({
		durations: [4 * MIN],
		failed: 1,
		stopped: 0,
	});
});

test("counts the use of the tools and of the remote", () => {
	pr(1)
		.add("line_tagged", 1)
		.add("line_tagged", 2)
		.add("file_tagged", 3)
		.add("one_pager_generated", 4, { status: "ready", is_edit: false })
		.add("one_pager_generated", 5, { status: "stopped", is_edit: false })
		.add("one_pager_generated", 6, { status: "ready", is_edit: true })
		.add("chat_toggled", 7, { is_open: true })
		.add("chat_toggled", 8, { is_open: false })
		.add("chat_mode_changed", 9, { is_docked: false })
		.add("pr_opened_in_remote", 10)
		.add("pr_opened_in_remote", 11);
	expect(read().general).toMatchObject({
		tools: {
			taggedLines: 2,
			taggedFiles: 1,
			onePagersMade: 1,
			onePagersEdited: 1,
			panelOpened: 1,
			panelDocked: 0,
			panelFloated: 1,
		},
		remote: { opened: 1 },
		runs: { onePager: { durations: [0], failed: 0, stopped: 1 } },
	});
});

test("a review that crosses the edge of the range", () => {
	layersPr();
	// The range starts after a.ts is done, and has the approval.
	const late = read({ from: at(10) });
	expect(late.general).toMatchObject({
		approved: 1,
		// b.ts and c.ts.
		doneLines: 40,
		openedLines: 0,
		messages: 2,
		reviewMs: [3 * MIN],
	});
	// The comparison has the full review.
	expect(only(late.reviews)).toMatchObject({
		doneLines: 80,
		approvalMs: 11.5 * MIN,
	});
	// The range ends before the approval.
	const early = read({ to: at(7.2) });
	expect(early.reviews).toEqual([]);
	expect(early.general).toMatchObject({ approved: 0, doneLines: 40 });
	// Here a.ts has no mark.
	expect(read({ to: at(7.6) }).general.doneLines).toBe(0);
});

test("an approval counts when it still stands", () => {
	const back = pr(1)
		.add("pr_opened", 0, { changed_lines: 1, changed_files: 1 })
		.add("pr_approved", 1, { source: "app", changed_lines: 1 })
		.add("pr_unapproved", 2);
	expect(read().general.approved).toBe(0);
	expect(only(read().reviews)).toMatchObject({
		wasTakenBack: true,
		hasOpenedCode: false,
		approvalMs: null,
	});
	back.add("pr_approved", 3, { source: "remote" });
	expect(read().general).toMatchObject({ approved: 1, approvedInRemote: 1 });
	// The review ended at its first approval.
	expect(only(read().reviews).endedAt).toBe(at(1));
});

test("a PR with no scores is not in the numbers about importance", () => {
	pr(1)
		.add("pr_opened", 0, { changed_lines: 10 })
		.add("diff_viewed", 1, {
			mode: "layers",
			...C,
			ranges: [range("c.ts", 1, 10)],
		});
	expect(read().general).toMatchObject({
		openedLines: 10,
		prsWithoutScores: 1,
		allByScore: { 0: 0 },
	});
	expect(only(read().reviews)).toMatchObject({ scores: null, important: null });
});

test("scores that come after a fast approval still count", () => {
	pr(1)
		.add("pr_opened", 0, { changed_lines: 10 })
		.add("pr_approved", 1, { source: "app", changed_lines: 10 })
		.add("importance_generated", 2, { status: "ready", lines_high: 10 });
	expect(only(read().reviews).importantLines).toBe(10);
});

test("a line that new commits moved is not more than all lines", () => {
	const moved = pr(1)
		.add("pr_opened", 0, { changed_lines: 10 })
		.add("importance_generated", 1, { status: "ready", lines_high: 10 });
	for (const [step, first] of [
		["s1", 1],
		["s2", 101],
	] as const)
		moved.add("section_marked_done", 2, {
			mode: "flows",
			...S1,
			step_id: step,
			is_done: true,
			ranges: [range("a.ts", first, first + 9, 4)],
		});
	expect(only(read().reviews).important?.done).toBe(10);
	expect(read().general.doneByScore[4]).toBe(10);
});

test("the filter of PRs, and the others of the same size", () => {
	layersPr(1);
	layersPr(3, DAY);
	flowsPr(2 * DAY);
	const all = read({ from: at(2 * DAY) });
	// The newest one first. Those with nothing in the range stay in the list.
	expect(all.prs.map(({ id, hasData }) => [id.at(-1), hasData])).toEqual([
		["2", true],
		["3", false],
		["1", false],
	]);
	expect(all.peers).toEqual([]);
	const one = read({ prs: ["gitlab.example.com/acme/shop!1"] });
	expect(one.general.reviewed).toBe(1);
	expect(one.reviews.map(({ id }) => id.at(-1))).toEqual(["1"]);
	expect(one.peers.map(({ id }) => id.at(-1))).toEqual(["3"]);
});

test("there is no file before the first event", () => {
	expect(readDashboard(join(dir, "none.db"), ALL)).toMatchObject({
		prs: [],
		reviews: [],
		general: { reviewed: 0 },
		fileBytes: 0,
	});
});

const rows = (file: string) => {
	const db = new Database(file, { readonly: true });
	const all = ["pr_events", "view_events", "done_events", "time_events"].map(
		(table) => db.query(`SELECT * FROM ${table}`).all(),
	);
	db.close();
	return JSON.stringify(all);
};

test("deletes some PRs or all, also from the disk", async () => {
	layersPr();
	flowsPr();
	deleteEvents(path, ["gitlab.example.com/acme/shop!1"]);
	expect(read().prs.map(({ name }) => name)).toEqual(["Remove an item"]);
	expect(await Bun.file(path).text()).not.toContain("Add a cart");
	deleteEvents(path, null);
	expect(read().prs).toEqual([]);
	// The review can go on writing.
	pr(5).add("pr_opened", 1, { pr_name: "Next" });
	expect(read().prs).toHaveLength(1);
});

test("exports a copy, with or without names", async () => {
	layersPr().add("layer_marked_done", 13, {
		layer_name: "Shop words",
		is_done: true,
		layer_files: [["a.ts", "done", 40, 5]],
	});
	flowsPr();
	const full = join(dir, "full.db");
	exportEvents(path, full, false);
	expect(rows(full)).toBe(rows(path));
	const hidden = join(dir, "hidden.db");
	exportEvents(path, hidden, true);
	expect(await Bun.file(hidden).text()).not.toMatch(
		/Add a cart|Remove an item|acme|Shop words|\b[abc]\.ts/,
	);
	// The same numbers, with the same file as the same number.
	expect(readDashboard(hidden, ALL).general).toEqual(read().general);
});
