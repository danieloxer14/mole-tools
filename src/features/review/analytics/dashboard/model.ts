import { z } from "zod";

/** What the dashboard asks for and gets. It has no server code. */

export const FilterSchema = z.object({
	/** The first moment of the range. Null for all time. */
	from: z.iso.datetime().nullable(),
	/** The first moment after the range. */
	to: z.iso.datetime().nullable(),
	/** Null for all pull requests. */
	prs: z.array(z.string()).min(1).nullable(),
});
export type Filter = z.infer<typeof FilterSchema>;

export const DeleteSchema = FilterSchema.pick({ prs: true });

export interface PrOption {
	id: string;
	name: string | null;
	lastAt: string;
	/** Something happened in the range. */
	hasData: boolean;
}

/** 0 is for lines with no score. */
export const SCORES = [0, 1, 2, 3, 4, 5] as const;
export type LinesByScore = Record<(typeof SCORES)[number], number>;

/** A share of something. The charts show both numbers. */
export interface Share {
	part: number;
	whole: number;
}

/** `flows` has each flow on its own, and `grouped` has the view with shared paths. */
export const CODE_MODES = ["layers", "files", "flows", "grouped"] as const;
export type CodeMode = (typeof CODE_MODES)[number];

/** A file that was marked in Code, or a step that was marked in Flows. */
export interface DoneItem {
	mode: CodeMode;
	name: string;
	lines: number;
	/** Active time until the mark. 0 when it was marked without opening it. */
	ms: number;
}

/**
 * Files and steps that were opened again. An open test belongs to its step, and the code
 * that a new run opens by itself is no repeat.
 */
export interface Repeats {
	/** All openings, also the first one of each file and step. */
	opens: number;
	/** Opened again with Next, in a list, or in another flow. In Code, every way. */
	again: number;
	/** In Flows: a look from a card, a name or a link, and the way back from it. */
	looks: number;
	/** Active time on code, and the parts of it after such an opening. */
	ms: number;
	againMs: number;
	looksMs: number;
}

/**
 * One pull request, from the first event to the first approval, or to the last event when
 * there is no approval. The filters never change what is in it.
 */
export interface Review {
	id: string;
	name: string | null;
	endedAt: string;
	approval: "app" | "remote" | null;
	/** An approval was taken back. */
	wasTakenBack: boolean;
	hasOpenedCode: boolean;
	lines: number | null;
	files: number | null;
	isOwn: boolean | null;
	/** All lines of the pull request. Null when there are no scores. */
	scores: LinesByScore | null;
	importantLines: number | null;
	/** Active time on code in each mode, which decides about the group. */
	codeMs: Record<CodeMode, number>;
	firstMode: CodeMode | null;
	overviewMs: number;
	modeChanges: number;
	/** Active time from the first opened code to the approval in the app. */
	approvalMs: number | null;
	clockMs: number | null;
	doneLines: number;
	openedLines: number;
	doneByScore: LinesByScore;
	items: DoneItem[];
	/** Null when there are no scores. */
	important: {
		done: number;
		neverOpened: number;
		onlyPreview: number;
		swept: number;
	} | null;
	/** Of the marked files and steps. */
	doneUnopened: Share;
	doneBeforeEnd: Share;
	openedAgain: Share;
	takenAway: Share;
	repeats: Repeats;
	chats: number;
	messages: number;
	comments: number;
	importantComments: Share;
	commentsInRemote: number | null;
	understanding: number | null;
}

export interface Runs {
	/** Of the runs that are ready, in milliseconds. */
	durations: number[];
	failed: number;
	stopped: number;
}

/** What happened in the range. */
export interface General {
	reviewed: number;
	approved: number;
	approvedInRemote: number;
	doneLines: number;
	openedLines: number;
	doneFiles: number;
	openedFiles: number;
	/** Done and all lines, of the pull requests that have scores. */
	doneByScore: LinesByScore;
	allByScore: LinesByScore;
	prsWithoutScores: number;
	/** Milliseconds for each file of each pull request. */
	fileMs: { layers: number[]; files: number[]; both: number[] };
	/** Milliseconds for each pull request. */
	overviewMs: number[];
	onePagerMs: number[];
	reviewMs: number[];
	chatMs: number;
	waitingMs: number;
	comments: { sent: number; opened: number; fromChat: number };
	chats: number;
	messages: number;
	answers: number;
	runs: Record<"layers" | "importance" | "flows" | "onePager", Runs>;
	remote: { opened: number; approved: number; comments: number };
	tools: {
		taggedLines: number;
		taggedFiles: number;
		onePagersMade: number;
		onePagersEdited: number;
		panelOpened: number;
		panelDocked: number;
		panelFloated: number;
	};
}

export interface Dashboard {
	prs: PrOption[];
	general: General;
	/** The pull requests of the filter whose review ended in the range. */
	reviews: Review[];
	/** With one selected pull request: the others of its size in the range. */
	peers: Review[];
	fileBytes: number;
}

export interface DashboardAnswer extends Dashboard {
	/** The pull request of this review. */
	currentPr: string;
	/** False when the file could not be opened or written. */
	isRecording: boolean;
}
