/**
 * Every event of the review analytics, with its table and its own fields. The server, the
 * browser and the tables all use this list. It has no server code.
 *
 * To change it: only add events and fields. An older mole-tools writes to the same file.
 */

export const MODES = ["overview", "layers", "files", "flows"] as const;
/** What the review shows. Layers and Files are the two tabs of Code. */
export type Mode = (typeof MODES)[number];

export const FLOWS_VIEWS = ["single", "grouped"] as const;
/** Flows has two: each flow on its own, or flows that share steps as one path. */
export type FlowsView = (typeof FLOWS_VIEWS)[number];

export const OPENED_BY = [
	/** The app, such as the first step of a run. */
	"start",
	/** Next, or a press on the step that comes next anyway. */
	"next",
	"previous",
	/** A press in the row of steps, or in the graph. */
	"stop",
	/** Another flow, or the list of important changes. */
	"tab",
	/** A look from a card, a name or a link, while the flow waits. */
	"link",
	/** Back, and each other way to end such a look. */
	"back",
	/** A test that opens below its step. */
	"test",
] as const;
/** What the user did to open a step of Flows. */
export type OpenedBy = (typeof OPENED_BY)[number];

export const PLACES = [
	"diff",
	"overview",
	"one-pager",
	"graph",
	"chat",
	"waiting",
] as const;
/** What the active time is about. */
export type Place = (typeof PLACES)[number];

type FieldType = "text" | "int" | "real" | "bool" | "json";
type Fields = Readonly<Record<string, FieldType>>;

/** Each event has these. */
export const COMMON_FIELDS = {
	event_id: "text",
	event: "text",
	at: "text",
	pr_id: "text",
	/** Null for work in the background. */
	mode: "text",
	/** Null outside of Flows. */
	flows_view: "text",
	/** One run of `mole-tools review`. */
	visit_id: "text",
	head_sha: "text",
	app_version: "text",
} as const satisfies Fields;

const GENERATION = {
	status: "text",
	duration_ms: "int",
	agent: "text",
	model: "text",
	/** The PR had no such result before. */
	is_first: "bool",
} as const;
/** Code of the final diff. `ranges` has `[file, side, first line, last line, importance]`. */
const CODE = {
	file: "text",
	changed_lines: "int",
	importance: "int",
	ranges: "json",
} as const;
const STEP = {
	build_id: "text",
	step_id: "text",
	files: "json",
	is_test: "bool",
} as const;
/**
 * Where in Flows the user was. A step can be in many flows, and it is still one event:
 * the path of a group has only the group, a flow that the user follows in it has both, a
 * flow on its own has only the flow, and the list of important changes has none.
 */
const IN_FLOW = { group_id: "text", flow_id: "text" } as const;
const DONE = { is_done: "bool" } as const;
const CHAT = { chat_id: "text", chat_kind: "text" } as const;
const MESSAGE = { user_messages: "int", agent_messages: "int" } as const;
const LINES = { side: "text", start_line: "int", end_line: "int" } as const;
const COMMENT = { draft_id: "text", file: "text", ...LINES } as const;

export const EVENTS = {
	pr_opened: {
		table: "pr_events",
		fields: {
			pr_name: "text",
			changed_lines: "int",
			changed_files: "int",
			test_lines: "int",
			ignored_files: "int",
			ignored_lines: "int",
			is_own: "bool",
			is_approved: "bool",
		},
	},
	pr_synced: {
		table: "pr_events",
		fields: {
			old_head_sha: "text",
			changed_lines: "int",
			changed_files: "int",
			files_lost_done: "int",
		},
	},
	pr_approved: {
		table: "pr_events",
		fields: {
			source: "text",
			changed_lines: "int",
			changed_files: "int",
			files_done: "int",
			layers_total: "int",
			layers_done: "int",
			flows_total: "int",
			flows_done: "int",
			importance_progress: "real",
			important_lines: "int",
			important_lines_opened: "int",
			important_lines_done: "int",
			chats_used: "int",
			comments_sent: "int",
			comments_in_remote: "int",
			was_out_of_date: "bool",
			is_own: "bool",
		},
	},
	pr_unapproved: { table: "pr_events", fields: {} },
	pr_opened_in_remote: { table: "pr_events", fields: {} },
	review_rated: { table: "pr_events", fields: { understanding: "int" } },

	layers_generated: {
		table: "generation_events",
		fields: { ...GENERATION, layer_count: "int", files_in_no_layer: "int" },
	},
	importance_generated: {
		table: "generation_events",
		fields: {
			...GENERATION,
			lines_skip: "int",
			lines_low: "int",
			lines_moderate: "int",
			lines_high: "int",
			lines_critical: "int",
			lines_unscored: "int",
		},
	},
	flows_generated: {
		table: "generation_events",
		fields: {
			...GENERATION,
			flow_count: "int",
			stop_count: "int",
			step_count: "int",
			steps_in_no_flow: "int",
			left_out_flows: "int",
		},
	},
	one_pager_generated: {
		table: "generation_events",
		fields: { ...GENERATION, is_edit: "bool", is_regenerated: "bool" },
	},

	mode_changed: { table: "view_events", fields: {} },
	diff_viewed: { table: "view_events", fields: CODE },
	section_viewed: {
		table: "view_events",
		fields: {
			view_action: "text",
			...CODE,
			...STEP,
			...IN_FLOW,
			opened_by: "text",
			hover_count: "int",
			hover_ms: "int",
		},
	},

	file_marked_done: {
		table: "done_events",
		fields: { ...DONE, ...CODE, was_opened: "bool" },
	},
	section_marked_done: {
		table: "done_events",
		fields: { ...DONE, ...CODE, ...STEP, was_opened: "bool" },
	},
	layer_marked_done: {
		table: "done_events",
		fields: {
			...DONE,
			layer_id: "text",
			layer_name: "text",
			changed_lines: "int",
			files_total: "int",
			files_done: "int",
			important_lines: "int",
			important_lines_done: "int",
			important_lines_opened: "int",
			important_lines_swept: "int",
			/** `[file, "done" | "opened" | "swept", changed lines, importance]`. */
			layer_files: "json",
		},
	},

	time_spent: {
		table: "time_events",
		fields: {
			place: "text",
			active_ms: "int",
			file: "text",
			build_id: "text",
			step_id: "text",
			...IN_FLOW,
			shown_lines: "int",
			scroll_share: "real",
		},
	},

	chat_created: {
		table: "chat_events",
		fields: { ...CHAT, origin: "text" },
	},
	chat_message_sent: {
		table: "chat_events",
		fields: {
			...CHAT,
			...MESSAGE,
			tagged_files: "json",
			tagged_ranges: "int",
		},
	},
	chat_message_received: {
		table: "chat_events",
		fields: { ...CHAT, ...MESSAGE, status: "text", duration_ms: "int" },
	},
	line_tagged: {
		table: "chat_events",
		fields: { ...CHAT, file: "text", ...LINES },
	},
	file_tagged: { table: "chat_events", fields: { ...CHAT, file: "text" } },
	chat_toggled: {
		table: "chat_events",
		fields: { ...CHAT, is_open: "bool", cause: "text" },
	},
	chat_mode_changed: {
		table: "chat_events",
		fields: { ...CHAT, is_docked: "bool" },
	},

	comment_opened: { table: "comment_events", fields: COMMENT },
	comment_from_chat_started: {
		table: "comment_events",
		fields: { ...COMMENT, chat_id: "text" },
	},
	comment_from_chat_ended: {
		table: "comment_events",
		fields: {
			...COMMENT,
			chat_id: "text",
			status: "text",
			duration_ms: "int",
			comment_length: "int",
		},
	},
	comment_sent: {
		table: "comment_events",
		fields: { ...COMMENT, comment_length: "int", importance: "int" },
	},
} as const satisfies Record<string, { table: string; fields: Fields }>;

export type EventName = keyof typeof EVENTS;
type FieldsOf<Name extends EventName> = (typeof EVENTS)[Name]["fields"];
type ValueOf<Type> = Type extends "text"
	? string
	: Type extends "int" | "real"
		? number
		: Type extends "bool"
			? boolean
			: readonly unknown[];

/** The own fields of an event. Null when the value is not known. */
export type EventFields<Name extends EventName> = {
	[Field in keyof FieldsOf<Name>]: ValueOf<FieldsOf<Name>[Field]> | null;
};

/**
 * An event that is still going on is sent again with the same ID. Then these fields get the
 * larger value, and nothing else changes.
 */
export const GROWING_FIELDS: readonly string[] = [
	"active_ms",
	"shown_lines",
	"scroll_share",
	"hover_count",
	"hover_ms",
];

export const tableNames = (): string[] => [
	...new Set(Object.values(EVENTS).map(({ table }) => table)),
];

/** The columns of a table: those of each event in it. */
export function columnsOf(table: string): Record<string, FieldType> {
	return Object.assign(
		{},
		COMMON_FIELDS,
		...Object.values(EVENTS)
			.filter((event) => event.table === table)
			.map(({ fields }) => fields),
	);
}
