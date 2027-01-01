import type { FlowsView, Mode, OpenedBy, Place } from "../../analytics/events";
import type { Observation } from "../../analytics/observations";
import type { ChatTag } from "../../chat-tags";
import type { ChatKind } from "../../state";
import { ActiveClock, type PageSigns } from "./active-clock";
import type { PageView } from "./sender";

/** Code counts as shown after this much active time. */
const SHOWN_MS = 1_000;
const SEND_TIME_MS = 15_000;
const SEEN_KEY = "analytics-seen";

/** What the review shows, without what only Flows knows. */
export interface ReviewScreen {
	mode: Mode;
	/** The view that Flows has, also while it is not open. */
	flowsView: FlowsView;
	/** In Flows, `showFlows` says it. */
	place: Extract<Place, "diff" | "overview" | "one-pager" | "waiting">;
	/** The open file of Code. */
	file: string | null;
	headSha: string;
	/** Settings is over the review. */
	isCovered: boolean;
	isChatOpen: boolean;
	chat: { id: string | null; kind: ChatKind };
}

/** The open step of Flows. */
export interface FlowsScreen {
	buildId: string;
	stepId: string;
	/** The group whose path is open. Null for a flow on its own. */
	groupId: string | null;
	/** In a group, only the flow that the user follows. */
	flowId: string | null;
	openedBy: Exclude<OpenedBy, "test">;
	showsGraph: boolean;
}

/** Code that is drawn: the diff of a file in Code, or a step in Flows. */
export type ShownCode = { file: string } | { stepId: string };

export type HoverAction = "inlineHover" | "cardHover";

export type PanelAction =
	| { is_open: boolean; cause: "button" | "tag" | "explain" }
	| { is_docked: boolean };

export interface ObserverOptions {
	page: PageSigns;
	/** The time of day, in milliseconds. */
	time: () => number;
	/** How far down the open code is scrolled, from 0 to 1. */
	scrollShare: (mode: Mode) => number | null;
	send: (observation: Observation) => void;
	onView: (view: PageView) => void;
	storage: Pick<Storage, "getItem" | "setItem">;
}

type Own<Each> = Each extends Observation
	? Omit<Each, "id" | "at" | "mode" | "flows_view" | "headSha">
	: never;
type TimeSpent = Extract<Observation, { event: "time_spent" }>;
type Viewed = Extract<Observation, { event: "section_viewed" }>;

/** One visit to one place. */
interface Visit {
	key: string;
	row: TimeSpent;
	sentMs: number;
}

/** What `time_spent` and the views are about now. */
interface Shown {
	/** Another one starts a new visit. */
	visitKey: string;
	/** The open file or step, for the code of one revision. */
	key: string;
	/** The same step in another flow, or in the other view of Flows, is another visit. */
	path: string;
	area: "code" | "flows" | null;
	place: Place;
	file: string | null;
	flows: FlowsScreen | null;
}

/** The last code that this tab showed, and its tests. A reload does not show it again. */
type Seen = Partial<
	Record<"code" | "flows", { key: string; codes: readonly string[] }>
>;

const keyOf = (code: ShownCode) =>
	"file" in code ? `file ${code.file}` : `step ${code.stepId}`;

/**
 * Looks at what is on the screen, and says what the user saw and for how long. The review
 * only tells it what it draws. All rules about what counts are here.
 */
export class Observer {
	private readonly clock: ActiveClock;
	private screen: ReviewScreen | null = null;
	private flows: FlowsScreen | null = null;
	/** With how many parts of the page draw it, and its active time. */
	private readonly codes = new Map<
		string,
		{ code: ShownCode; parts: number; ms: number }
	>();
	private hovers = new Map<string, Viewed>();
	private hovered: Viewed | null = null;
	private hoveredFor = "";
	private visit: Visit | null = null;
	/** The last press or key was in the agent panel. */
	private isInChat = false;
	private seen: Seen;

	constructor(private readonly options: ObserverOptions) {
		this.clock = new ActiveClock(options.page);
		this.seen = JSON.parse(options.storage.getItem(SEEN_KEY) ?? "{}");
	}

	// What the review draws.

	show(screen: ReviewScreen): void {
		const before = this.screen;
		this.change(() => {
			this.screen = screen;
		});
		const { mode, flowsView } = screen;
		if (before?.mode === mode && before.flowsView === flowsView) return;
		// Another view of Flows is no other mode.
		if (before && before.mode !== mode) this.send({ event: "mode_changed" });
		this.options.onView({ mode, flowsView });
	}

	/** Null when Flows has no open step. */
	showFlows(flows: FlowsScreen | null): void {
		this.change(() => {
			this.flows = flows;
		});
	}

	/** Gives the function to call when the code is gone. */
	showCode(code: ShownCode): () => void {
		const key = keyOf(code);
		this.change(() => {
			const known = this.codes.get(key);
			if (known) known.parts++;
			else this.codes.set(key, { code, parts: 1, ms: 0 });
		});
		return () =>
			this.change(() => {
				const known = this.codes.get(key);
				if (known && --known.parts === 0) this.codes.delete(key);
			});
	}

	/** A preview of a step is open. Gives the function to call when it closes. */
	hover(stepId: string, action: HoverAction): () => void {
		this.count();
		const shown = this.shown();
		const flows = shown?.flows;
		if (!shown || !flows) return () => {};
		const from = `${shown.key} ${shown.path}`;
		if (this.hoveredFor !== from) this.hovers = new Map();
		this.hoveredFor = from;
		const key = `${action} ${stepId}`;
		const hovered: Viewed = this.hovers.get(key) ?? {
			...this.common(),
			event: "section_viewed",
			build_id: flows.buildId,
			step_id: stepId,
			group_id: flows.groupId,
			flow_id: flows.flowId,
			view_action: action,
			opened_by: null,
			hover_count: 0,
			hover_ms: 0,
		};
		hovered.hover_count = (hovered.hover_count ?? 0) + 1;
		this.hovers.set(key, hovered);
		this.hovered = hovered;
		return () => {
			this.count();
			if (this.hovered === hovered) this.endHover();
		};
	}

	// What the user does.

	/** `isInChat` is null when the place says nothing, such as for a move of the pointer. */
	input(isInChat: boolean | null): void {
		this.count();
		this.clock.input();
		if (isInChat !== null) this.isInChat = isInChat;
	}

	tagged(tag: ChatTag): void {
		if (!("path" in tag)) return;
		const about = { ...this.chat(), file: tag.path };
		if ("startLine" in tag)
			this.send({
				event: "line_tagged",
				...about,
				side: "side" in tag ? tag.side : "new",
				start_line: tag.startLine,
				end_line: tag.endLine,
			});
		else this.send({ event: "file_tagged", ...about });
	}

	panelChanged(action: PanelAction): void {
		this.send(
			"is_open" in action
				? { event: "chat_toggled", ...this.chat(), ...action }
				: { event: "chat_mode_changed", ...this.chat(), ...action },
		);
	}

	openedRemote(): void {
		this.send({ event: "pr_opened_in_remote" });
	}

	/** The answer to the question after an approval, from 1 to 5. */
	rated(understanding: number): void {
		this.send({ event: "review_rated", understanding });
	}

	// The time.

	/** Each second, and when the page comes to the front or goes away. */
	count(): void {
		const ms = this.clock.take();
		const shown = this.shown();
		if (ms === 0 || !shown) return;
		this.addViews(shown, ms);
		this.addTime(shown, ms);
		if (this.hovered)
			this.hovered.hover_ms = (this.hovered.hover_ms ?? 0) + Math.round(ms);
	}

	/** The page is in front again, so this tab decides about the mode. */
	cameToFront(): void {
		this.count();
		if (!this.screen) return;
		const { mode, flowsView } = this.screen;
		this.options.onView({ mode, flowsView });
	}

	/** The page can be gone after this. */
	wentAway(): void {
		this.count();
		this.sendTime();
	}

	leave(): void {
		this.wentAway();
		this.endHover();
	}

	private change(change: () => void): void {
		this.count();
		const before = this.shown();
		change();
		const after = this.shown();
		if (before?.visitKey === after?.visitKey) return;
		// A file link in a chat opens code, and then the code is what counts.
		this.isInChat = false;
		this.sendTime();
		this.visit = null;
	}

	private shown(): Shown | null {
		const { screen } = this;
		const open = screen && !screen.isCovered ? this.openCode(screen) : null;
		return (
			open && {
				...open,
				// The same file in Layers and in Files is the same code, but not the same time.
				visitKey: `${screen?.mode} ${open.place} ${open.key} ${open.path}`,
			}
		);
	}

	private openCode(screen: ReviewScreen): Omit<Shown, "visitKey"> | null {
		const flows = this.flows;
		const { mode, flowsView, place, file, headSha } = screen;
		if (mode === "flows")
			return flows
				? {
						key: `${flows.buildId} ${flows.stepId}`,
						path: `${flowsView} ${flows.groupId} ${flows.flowId}`,
						area: "flows",
						place: flows.showsGraph ? "graph" : "diff",
						file: null,
						flows,
					}
				: {
						key: mode,
						path: flowsView,
						area: null,
						place: "waiting",
						file: null,
						flows,
					};
		if (place !== "diff")
			return {
				key: mode,
				path: "",
				area: null,
				place,
				file: null,
				flows: null,
			};
		return file === null
			? null
			: {
					key: `${headSha} ${file}`,
					path: "",
					area: "code",
					place,
					file,
					flows: null,
				};
	}

	/** The code of the open view. The other views keep theirs, but hide it. */
	private codesOf({ area, place, file, flows }: Shown) {
		if (place !== "diff") return [];
		return [...this.codes.values()]
			.filter(({ code }) =>
				"file" in code
					? area === "code" && code.file === file
					: area === "flows",
			)
			.toSorted(
				(a, b) =>
					Number(isStep(b.code, flows?.stepId)) -
					Number(isStep(a.code, flows?.stepId)),
			);
	}

	private addViews(shown: Shown, ms: number): void {
		const { key, area, flows } = shown;
		if (!area) return;
		for (const each of this.codesOf(shown)) {
			each.ms += ms;
			if (each.ms < SHOWN_MS) continue;
			const { code } = each;
			const last = this.seen[area];
			const codes = last?.key === key ? last.codes : [];
			if (codes.includes(keyOf(code))) continue;
			this.seen = {
				...this.seen,
				[area]: { key, codes: [...codes, keyOf(code)] },
			};
			this.options.storage.setItem(SEEN_KEY, JSON.stringify(this.seen));
			if ("file" in code) this.send({ event: "diff_viewed", file: code.file });
			else if (flows)
				this.send({
					event: "section_viewed",
					build_id: flows.buildId,
					step_id: code.stepId,
					group_id: flows.groupId,
					flow_id: flows.flowId,
					view_action: "full",
					opened_by: isStep(code, flows.stepId) ? flows.openedBy : "test",
					hover_count: null,
					hover_ms: null,
				});
		}
	}

	private addTime(shown: Shown, ms: number): void {
		const isChat = this.isInChat && this.screen?.isChatOpen === true;
		const place = isChat ? "chat" : shown.place;
		const key = isChat ? "chat" : shown.visitKey;
		const { file, flows } = shown;
		if (this.visit?.key !== key) {
			this.sendTime();
			this.visit = {
				key,
				sentMs: 0,
				row: {
					...this.common(ms),
					event: "time_spent",
					place,
					active_ms: 0,
					file: isChat ? null : file,
					build_id: isChat ? null : (flows?.buildId ?? null),
					group_id: isChat ? null : (flows?.groupId ?? null),
					flow_id: isChat ? null : (flows?.flowId ?? null),
					step_ids: isChat || !flows ? [] : [flows.stepId],
					scroll_share: null,
				},
			};
		}
		const { row, sentMs } = this.visit;
		row.active_ms += ms;
		if (place === "diff") this.addCode(row, shown);
		if (row.active_ms - sentMs >= SEND_TIME_MS) this.sendTime();
	}

	private addCode(row: TimeSpent, shown: Shown): void {
		const codes = this.codesOf(shown);
		for (const { code } of codes)
			if ("stepId" in code && !row.step_ids.includes(code.stepId))
				row.step_ids.push(code.stepId);
		// A page that still loads has no height, and would be at its end.
		const isDrawn = codes.some(({ ms }) => ms >= SHOWN_MS);
		const share =
			isDrawn && this.screen
				? this.options.scrollShare(this.screen.mode)
				: null;
		if (share !== null)
			row.scroll_share = Math.max(row.scroll_share ?? 0, share);
	}

	private sendTime(): void {
		const { visit } = this;
		if (!visit || Math.round(visit.row.active_ms - visit.sentMs) === 0) return;
		visit.sentMs = visit.row.active_ms;
		this.options.send({
			...visit.row,
			active_ms: Math.round(visit.row.active_ms),
			step_ids: [...visit.row.step_ids],
		});
	}

	private endHover(): void {
		if (this.hovered) this.options.send({ ...this.hovered });
		this.hovered = null;
	}

	private chat() {
		const chat = this.screen?.chat;
		return { chat_id: chat?.id ?? null, chat_kind: chat?.kind ?? "review" };
	}

	private send(own: Own<Observation>): void {
		if (this.screen) this.options.send({ ...this.common(), ...own });
	}

	private common(agoMs = 0) {
		return {
			id: crypto.randomUUID(),
			at: new Date(this.options.time() - agoMs).toISOString(),
			mode: this.screen?.mode ?? "overview",
			flows_view: this.screen?.flowsView ?? "single",
			headSha: this.screen?.headSha ?? "",
		};
	}
}

const isStep = (code: ShownCode, stepId: string | undefined) =>
	"stepId" in code && code.stepId === stepId;
