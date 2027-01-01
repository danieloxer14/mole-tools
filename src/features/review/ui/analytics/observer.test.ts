import { beforeEach, describe, expect, test } from "bun:test";
import {
	type Observation,
	ObservationSchema,
} from "../../analytics/observations";
import { type FlowsScreen, Observer, type ReviewScreen } from "./observer";

/** A page with a false clock. Each test moves the time by hand. */
function openPage(storage = new Map<string, string>()) {
	let now = 0;
	const page = { isVisible: true, hasFocus: true, scroll: 0.4 };
	const sent: Observation[] = [];
	const modes: string[] = [];
	const observer = new Observer({
		page: {
			now: () => now,
			isVisible: () => page.isVisible,
			hasFocus: () => page.hasFocus,
		},
		time: () => now,
		scrollShare: () => page.scroll,
		send: (observation) =>
			sent.push(ObservationSchema.parse(structuredClone(observation))),
		onView: ({ mode, flowsView }) =>
			modes.push(flowsView === "single" ? mode : `${mode} ${flowsView}`),
		storage: {
			getItem: (key) => storage.get(key) ?? null,
			setItem: (key, value) => void storage.set(key, value),
		},
	});
	let screen: ReviewScreen = {
		mode: "overview",
		flowsView: "single",
		place: "overview",
		file: "a.ts",
		headSha: "head",
		isCovered: false,
		isChatOpen: true,
		chat: { id: "c1", kind: "review" },
	};
	const show = (change: Partial<ReviewScreen>) => {
		screen = { ...screen, ...change };
		observer.show(screen);
	};
	show({});
	return {
		observer,
		page,
		storage,
		sent,
		modes,
		show,
		/** Opens a file in Code, as the page does it. */
		open: (file: string, mode: "layers" | "files" = "layers") => {
			const close = observer.showCode({ file });
			show({ mode, place: "diff", file });
			return close;
		},
		/** Opens a step in Flows. The parts of the page tell it before the page does. */
		step: (stepId: string, change: Partial<FlowsScreen> = {}) => {
			const close = observer.showCode({ stepId });
			show({ mode: "flows", place: "diff" });
			observer.showFlows({
				buildId: "b1",
				stepId,
				groupId: null,
				flowId: "f1",
				openedBy: "next",
				showsGraph: false,
				...change,
			});
			return close;
		},
		/** The user looks at the page, and moves the pointer now and then. */
		look: (seconds: number, isHere = true) => {
			for (let i = 0; i < seconds; i++) {
				now += 1_000;
				if (isHere) observer.input(null);
				else observer.count();
			}
		},
		jump: (ms: number) => {
			now += ms;
			observer.count();
		},
		of: <Name extends Observation["event"]>(event: Name) =>
			sent.filter(
				(each): each is Extract<Observation, { event: Name }> =>
					each.event === event,
			),
		/** The last state of each visit, as the server has it. */
		times: () => {
			observer.leave();
			const last = new Map(
				sent.flatMap((each) =>
					each.event === "time_spent" ? [[each.id, each] as const] : [],
				),
			);
			return [...last.values()].map(({ place, active_ms, file, step_ids }) => [
				place,
				active_ms / 1_000,
				file ?? step_ids.join(" "),
			]);
		},
	};
}
type Page = ReturnType<typeof openPage>;
let page: Page;
beforeEach(() => {
	page = openPage();
});
const viewed = ({ of }: Page = page) => [
	...of("diff_viewed").map(({ mode, file }) => `${mode} ${file}`),
	...of("section_viewed").map(
		({ step_id, view_action }) => `${step_id} ${view_action}`,
	),
];

describe("code counts as viewed after one second on the screen", () => {
	test("a file in Layers and in Files", () => {
		const close = page.open("a.ts");
		page.jump(900);
		expect(viewed()).toEqual([]);
		page.jump(200);
		close();
		page.open("b.ts", "files");
		page.look(3);
		expect(viewed()).toEqual(["layers a.ts", "files b.ts"]);
	});

	test("a step, and each test that the user opens below it", () => {
		page.step("s1");
		page.look(2);
		page.observer.showCode({ stepId: "t1" });
		page.look(2);
		expect(page.of("section_viewed")).toMatchObject([
			{ step_id: "s1", build_id: "b1", flow_id: "f1", view_action: "full" },
			{ step_id: "t1", flow_id: "f1", hover_count: null },
		]);
	});

	test("the same file again after another one", () => {
		for (const file of ["a.ts", "b.ts", "a.ts"]) {
			const close = page.open(file);
			page.look(2);
			close();
		}
		expect(viewed()).toEqual(["layers a.ts", "layers b.ts", "layers a.ts"]);
	});

	test("the same file with new commits", () => {
		page.open("a.ts");
		page.look(2);
		page.show({ headSha: "next" });
		page.look(2);
		expect(page.of("diff_viewed").map(({ headSha }) => headSha)).toEqual([
			"head",
			"next",
		]);
	});
});

/** Each of these must write no view. The code `a.ts` is on the page, as it always is. */
const NO_VIEW: Record<string, (page: Page) => void> = {
	"Overview, which hides Code": ({ observer }) => {
		observer.showCode({ file: "a.ts" });
	},
	"a diff that is closed, because it is long": ({ show }) =>
		show({ mode: "layers", place: "diff" }),
	"a file that is not the open one": ({ observer, show }) => {
		observer.showCode({ file: "b.ts" });
		show({ mode: "layers", place: "diff" });
	},
	"the graph, which hides the step": ({ step }) => {
		step("s1", { showsGraph: true });
	},
	"Flows with no open step": ({ observer, show }) => {
		observer.showCode({ stepId: "s1" });
		show({ mode: "flows" });
	},
	"Settings over the code": ({ open, show }) => {
		open("a.ts");
		show({ isCovered: true });
	},
	"a window behind another one": ({ page, open }) => {
		page.hasFocus = false;
		open("a.ts");
	},
	"a hidden tab": ({ page, open }) => {
		page.isVisible = false;
		open("a.ts");
	},
};
test.each(Object.entries(NO_VIEW))("no view: %s", (_, go) => {
	go(page);
	page.look(5);
	expect(viewed()).toEqual([]);
});

/** Each of these shows the same code again, after the user saw it. */
const SAME_CODE: Record<string, (page: Page) => Page | undefined> = {
	"a reload": ({ storage, observer }) => {
		observer.leave();
		const next = openPage(storage);
		next.open("a.ts");
		return next;
	},
	"a return from Overview": ({ show, look }) => {
		show({ mode: "overview", place: "overview" });
		look(3);
		show({ mode: "layers", place: "diff" });
		return undefined;
	},
	"the other tab of Code": ({ show }) => {
		show({ mode: "files" });
		return undefined;
	},
	"a new answer of the server": ({ show }) => {
		show({});
		return undefined;
	},
	"a look at another file that is too short": ({ show, jump }) => {
		show({ file: "b.ts" });
		jump(300);
		show({ file: "a.ts" });
		return undefined;
	},
};
test.each(Object.entries(SAME_CODE))("no second view: %s", (_, again) => {
	page.open("a.ts");
	page.look(2);
	const next = again(page) ?? page;
	next.look(5);
	expect([...viewed(page), ...(next === page ? [] : viewed(next))]).toEqual([
		"layers a.ts",
	]);
});

test("no second view: a step and its open tests after a reload, Code and the graph", () => {
	const open = (on: Page) => {
		on.step("s1");
		on.observer.showCode({ stepId: "t1" });
	};
	open(page);
	page.look(2);
	page.show({ mode: "layers", place: "diff" });
	page.observer.showFlows(null);
	page.look(2);
	page.step("s1", { showsGraph: true });
	page.look(2);
	page.step("s1");
	page.look(2);
	const next = openPage(page.storage);
	open(next);
	next.look(2);
	expect(viewed(page)).toEqual(["s1 full", "t1 full"]);
	expect(viewed(next)).toEqual([]);
});

describe("a preview", () => {
	beforeEach(() => {
		page.step("s1");
		page.look(2);
		page.sent.length = 0;
	});

	test("is one event when it closes, and again adds to it", () => {
		const first = page.observer.hover("s2", "cardHover");
		page.look(2);
		expect(page.sent).toEqual([]);
		first();
		page.look(1);
		const second = page.observer.hover("s2", "cardHover");
		page.look(3);
		second();
		const rows = page.of("section_viewed");
		expect(rows).toMatchObject([
			{ step_id: "s2", view_action: "cardHover", hover_count: 1 },
			{ hover_count: 2, hover_ms: 5_000 },
		]);
		expect(rows[0]?.hover_ms).toBe(2_000);
		expect(rows[1]?.id).toBe(rows[0]?.id ?? "");
	});

	test("of a name is another event, and so is one from another step", () => {
		page.observer.hover("s2", "cardHover")();
		page.observer.hover("s2", "inlineHover")();
		page.step("s3");
		page.observer.hover("s2", "cardHover")();
		const rows = page.of("section_viewed");
		expect(rows.map(({ view_action }) => view_action)).toEqual([
			"cardHover",
			"inlineHover",
			"cardHover",
		]);
		expect(new Set(rows.map(({ id }) => id)).size).toBe(3);
	});

	test("that is open when the page closes is not lost", () => {
		page.observer.hover("s2", "cardHover");
		page.look(2);
		page.observer.leave();
		expect(page.of("section_viewed")).toMatchObject([{ hover_ms: 2_000 }]);
	});
});

describe("mode changed", () => {
	test("only when the mode is another one, and never at the start", () => {
		expect(page.sent).toEqual([]);
		page.open("a.ts", "layers");
		page.show({ file: "b.ts" });
		page.show({ mode: "files" });
		page.step("s1");
		page.step("s2");
		expect(page.of("mode_changed").map(({ mode }) => mode)).toEqual([
			"layers",
			"files",
			"flows",
		]);
	});

	test("the server hears each mode at once, and again when the tab comes to the front", () => {
		page.open("a.ts", "layers");
		page.observer.cameToFront();
		expect(page.modes).toEqual(["overview", "layers", "layers"]);
	});
});

describe("the two views of Flows", () => {
	const inGroup = { groupId: "group f1", flowId: null };

	test("another view is no other mode, and later events have it", () => {
		const close = page.step("s1");
		page.look(2);
		page.sent.length = 0;
		close();
		page.show({ flowsView: "grouped" });
		page.step("s2", inGroup);
		page.look(2);
		page.observer.openedRemote();
		page.observer.leave();
		expect(page.of("mode_changed")).toEqual([]);
		expect(page.modes).toEqual(["overview", "flows", "flows grouped"]);
		const views = page.sent.map(({ event, flows_view }) => [event, flows_view]);
		expect(views).toEqual([
			// The time before the change.
			["time_spent", "single"],
			["section_viewed", "grouped"],
			["pr_opened_in_remote", "grouped"],
			["time_spent", "grouped"],
		]);
		page.observer.cameToFront();
		expect(page.modes.at(-1)).toBe("flows grouped");
	});

	test("the same step in the group and in one flow of it has two times and one view", () => {
		page.show({ flowsView: "grouped" });
		page.step("s1", { ...inGroup, openedBy: "start" });
		page.look(3);
		page.step("s1", { groupId: "group f1", flowId: "f2", openedBy: "tab" });
		page.look(4);
		page.observer.hover("s3", "cardHover")();
		page.observer.leave();
		expect(page.of("time_spent")).toMatchObject([
			{ group_id: "group f1", flow_id: null, active_ms: 3_000 },
			{ group_id: "group f1", flow_id: "f2", active_ms: 4_000 },
		]);
		expect(page.of("section_viewed")).toMatchObject([
			{
				step_id: "s1",
				...{ group_id: "group f1", flow_id: null },
				opened_by: "start",
			},
			{ step_id: "s3", group_id: "group f1", flow_id: "f2", opened_by: null },
		]);
	});

	test("the large path is the graph of the grouped view", () => {
		page.show({ flowsView: "grouped" });
		page.step("s1", { ...inGroup, showsGraph: true });
		page.look(3);
		page.observer.leave();
		expect(page.of("time_spent")).toMatchObject([
			{ place: "graph", flows_view: "grouped", group_id: "group f1" },
		]);
	});

	test("a view says what opened it, and an open test is no opening of a step", () => {
		const close = page.step("s1", { openedBy: "link" });
		page.look(2);
		page.observer.showCode({ stepId: "t1" });
		page.look(2);
		close();
		page.step("s2", { openedBy: "back" });
		page.look(2);
		expect(
			page
				.of("section_viewed")
				.map(({ step_id, opened_by }) => [step_id, opened_by]),
		).toEqual([
			["s1", "link"],
			["t1", "test"],
			["s2", "back"],
			["t1", "test"],
		]);
	});
});

describe("active time", () => {
	test("each place has its own, and together they are all of it", () => {
		page.look(5);
		page.open("a.ts");
		page.look(10);
		page.show({ file: "b.ts" });
		page.look(4);
		page.show({ mode: "overview", place: "one-pager" });
		page.look(3);
		page.show({ place: "waiting" });
		page.look(2);
		page.step("s1");
		page.observer.showCode({ stepId: "t1" });
		page.look(6);
		page.observer.showFlows({
			buildId: "b1",
			stepId: "s1",
			groupId: null,
			flowId: "f1",
			openedBy: "next",
			showsGraph: true,
		});
		page.look(1);
		page.observer.showFlows(null);
		page.look(7);
		const times = page.times();
		expect(times).toEqual([
			["overview", 5, ""],
			["diff", 10, "a.ts"],
			["diff", 4, "b.ts"],
			["one-pager", 3, ""],
			["waiting", 2, ""],
			["diff", 6, "s1 t1"],
			["graph", 1, "s1"],
			["waiting", 7, ""],
		]);
		const sum = times.reduce((all, [, seconds]) => all + Number(seconds), 0);
		expect(sum).toBe(38);
	});

	test("of one file is apart for Layers and for Files", () => {
		page.open("a.ts", "layers");
		page.look(4);
		page.show({ mode: "files" });
		page.look(3);
		page.observer.leave();
		expect(
			page.of("time_spent").map(({ mode, active_ms }) => [mode, active_ms]),
		).toEqual([
			["layers", 4_000],
			["files", 3_000],
		]);
	});

	test("stops when the window is behind, when the tab is hidden, and under Settings", () => {
		page.open("a.ts");
		page.look(3);
		page.page.hasFocus = false;
		page.observer.wentAway();
		page.look(60);
		page.page.hasFocus = true;
		page.observer.cameToFront();
		page.look(3);
		page.page.isVisible = false;
		page.observer.wentAway();
		page.look(60);
		page.page.isVisible = true;
		page.observer.cameToFront();
		page.look(3);
		page.show({ isCovered: true });
		page.look(60);
		page.show({ isCovered: false });
		page.look(3);
		const seconds = page.times().map(([, each]) => each);
		expect(seconds).toEqual([9, 3]);
	});

	test("stops two minutes after the last input, and goes on with the next one", () => {
		page.open("a.ts");
		page.look(10);
		page.look(600, false);
		page.look(10);
		// The input that ends the break does not count the break.
		expect(page.times()).toEqual([["diff", 10 + 120 + 9, "a.ts"]]);
	});

	test("does not count a night with the laptop closed", () => {
		page.open("a.ts");
		page.look(5);
		page.jump(9 * 60 * 60_000);
		page.look(5);
		// The night is one count of at most 2 seconds, and the first input ends the break.
		expect(page.times()).toEqual([["diff", 5 + 2 + 4, "a.ts"]]);
	});

	test("is sent each 15 seconds and when the window goes away, always as one row", () => {
		page.open("a.ts");
		page.look(40);
		expect(page.of("time_spent").map(({ active_ms }) => active_ms)).toEqual([
			15_000, 30_000,
		]);
		page.observer.wentAway();
		const rows = page.of("time_spent");
		expect(rows.at(-1)?.active_ms).toBe(40_000);
		expect(new Set(rows.map(({ id }) => id)).size).toBe(1);
		// It has the time of its start.
		expect(rows[0]?.at).toBe(new Date(0).toISOString());
	});

	test("has how far down the user came, and not where the page was while it loaded", () => {
		page.show({ mode: "layers", place: "diff" });
		page.page.scroll = 1;
		page.look(3);
		page.page.scroll = 0.3;
		page.observer.showCode({ file: "a.ts" });
		page.look(3);
		page.page.scroll = 0.7;
		page.look(1);
		page.page.scroll = 0.1;
		page.look(1);
		page.observer.leave();
		expect(page.of("time_spent").at(-1)?.scroll_share).toBe(0.7);
	});

	test("two tabs of one review never count the same second", () => {
		const other = openPage();
		other.page.hasFocus = false;
		other.observer.wentAway();
		for (const each of [page, other]) each.open("a.ts");
		for (const each of [page, other]) each.look(5);
		page.page.hasFocus = false;
		page.observer.wentAway();
		other.page.hasFocus = true;
		other.observer.cameToFront();
		for (const each of [page, other]) each.look(5);
		expect(page.times()).toEqual([["diff", 5, "a.ts"]]);
		expect(other.times()).toEqual([["diff", 5, "a.ts"]]);
	});
});

describe("time in the chat", () => {
	beforeEach(() => {
		page.open("a.ts");
		page.look(3);
	});

	test("starts with a press or a key in the panel, and ends with one in the review", () => {
		page.observer.input(true);
		page.look(5);
		page.observer.input(false);
		page.look(2);
		expect(page.times()).toEqual([
			["diff", 3, "a.ts"],
			["chat", 5, ""],
			["diff", 2, "a.ts"],
		]);
	});

	test("ends when the panel closes, and when the chat opens a file", () => {
		page.observer.input(true);
		page.look(5);
		page.show({ isChatOpen: false });
		page.look(2);
		page.show({ isChatOpen: true });
		page.observer.input(true);
		page.look(4);
		page.show({ file: "b.ts" });
		page.look(1);
		expect(page.times()).toEqual([
			["diff", 3, "a.ts"],
			["chat", 5, ""],
			["diff", 2, "a.ts"],
			["chat", 4, ""],
			["diff", 1, "b.ts"],
		]);
	});
});

test("tags and the panel have the open chat", () => {
	const { observer } = page;
	observer.tagged({ kind: "file", path: "a.ts" });
	const lines = { path: "a.ts", startLine: 2, endLine: 4 };
	observer.tagged({ ...lines, side: "old", hunk: "@@" });
	observer.tagged({ ...lines, kind: "markdown" });
	// These are not code.
	observer.tagged({ kind: "description", quote: "All" });
	observer.tagged({ kind: "one-pager", quote: "All" });
	observer.panelChanged({ is_open: false, cause: "button" });
	observer.panelChanged({ is_docked: true });
	observer.openedRemote();
	const chat = { chat_id: "c1", chat_kind: "review" };
	expect(page.sent).toMatchObject([
		{ event: "file_tagged", ...chat, file: "a.ts" },
		{ event: "line_tagged", side: "old", start_line: 2, end_line: 4 },
		{ event: "line_tagged", side: "new" },
		{ event: "chat_toggled", ...chat, is_open: false, cause: "button" },
		{ event: "chat_mode_changed", is_docked: true },
		{ event: "pr_opened_in_remote" },
	]);
});
