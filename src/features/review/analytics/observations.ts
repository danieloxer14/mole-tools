import { z } from "zod";
import { FLOWS_VIEWS, MODES, OPENED_BY, PLACES } from "./events";

/**
 * What the browser tells the server. It says only what the user did. The server adds the
 * size and the importance. It has no server code.
 */

const observed = {
	id: z.string().min(1).max(100),
	at: z.iso.datetime(),
	mode: z.enum(MODES),
	/** The view that Flows has, also while it is not open. */
	flows_view: z.enum(FLOWS_VIEWS),
	/** The revision that the page shows. */
	headSha: z.string(),
};
const chat = {
	chat_id: z.string().nullable(),
	chat_kind: z.string(),
};
const step = { build_id: z.string(), step_id: z.string() };
const inFlow = {
	group_id: z.string().nullable(),
	flow_id: z.string().nullable(),
};
const count = z.number().int().nonnegative();
const line = z.number().int().positive();

export const ObservationSchema = z.discriminatedUnion("event", [
	z.object({ event: z.literal("mode_changed"), ...observed }),
	z.object({ event: z.literal("pr_opened_in_remote"), ...observed }),
	z.object({
		event: z.literal("review_rated"),
		...observed,
		understanding: z.number().int().min(1).max(5),
	}),
	z.object({
		event: z.literal("diff_viewed"),
		...observed,
		file: z.string(),
	}),
	z.object({
		event: z.literal("section_viewed"),
		...observed,
		...step,
		...inFlow,
		view_action: z.enum(["full", "inlineHover", "cardHover"]),
		/** Null for a preview. */
		opened_by: z.enum(OPENED_BY).nullable(),
		hover_count: count.nullable(),
		hover_ms: count.nullable(),
	}),
	z.object({
		event: z.literal("time_spent"),
		...observed,
		place: z.enum(PLACES),
		active_ms: count,
		file: z.string().nullable(),
		build_id: z.string().nullable(),
		...inFlow,
		/** The open step, and its open tests. */
		step_ids: z.array(z.string()),
		scroll_share: z.number().min(0).max(1).nullable(),
	}),
	z.object({
		event: z.literal("line_tagged"),
		...observed,
		...chat,
		file: z.string(),
		side: z.enum(["new", "old"]),
		start_line: line,
		end_line: line,
	}),
	z.object({
		event: z.literal("file_tagged"),
		...observed,
		...chat,
		file: z.string(),
	}),
	z.object({
		event: z.literal("chat_toggled"),
		...observed,
		...chat,
		is_open: z.boolean(),
		cause: z.enum(["button", "tag", "explain"]),
	}),
	z.object({
		event: z.literal("chat_mode_changed"),
		...observed,
		...chat,
		is_docked: z.boolean(),
	}),
]);
export type Observation = z.infer<typeof ObservationSchema>;

export const MAX_OBSERVATIONS = 200;

/** The body of `POST /api/analytics`. */
export const ObservationsSchema = z.object({
	mode: z.enum(MODES),
	flows_view: z.enum(FLOWS_VIEWS),
	/** With several tabs, the one with the focus decides about these two. */
	hasFocus: z.boolean(),
	observations: z.array(ObservationSchema).max(MAX_OBSERVATIONS),
});
export type Observations = z.infer<typeof ObservationsSchema>;
