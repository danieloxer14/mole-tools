import { createContext, useContext, useSyncExternalStore } from "react";
import type { LineLinks, LinkTarget } from "./link-lines";

/**
 * What the pointer or the keyboard is on, and what that opens. Each visit of a step has its
 * own store. So a move to another step ends the list, the preview and each timer, and no
 * code has to close them.
 */

export type Source =
	/** The card of a linked step. */
	| { kind: "card"; stepId: string }
	/** A line of the open step, the label at its end, or a name on it. */
	| {
			kind: "line" | "label" | "name";
			line: string;
			targets: readonly LinkTarget[];
	  }
	/** One step in the list of a line. */
	| { kind: "option"; line: string; target: LinkTarget };

/** The larger view of a linked step. */
export interface OpenPreview {
	source: Source;
	/** The link that it is about. Null when it is about all links of a card. */
	target: LinkTarget | null;
	stepId: string;
	/** What it opens beside. */
	anchor: Element;
}

export interface OpenList {
	line: string;
	targets: readonly LinkTarget[];
	anchor: Element;
}

export interface Pointing {
	over: Source | null;
	list: OpenList | null;
	preview: OpenPreview | null;
	/** The preview that opens when the pointer stays. */
	opens: { preview: OpenPreview; ms: number } | null;
	/** The preview closes when the pointer does not come back. */
	closes: { ms: number } | null;
}

export type PointingEvent =
	/** `canOpen` is false for a pointer that did not come here by itself. */
	| { type: "enter"; source: Source; anchor: Element; canOpen: boolean }
	| { type: "leave" }
	| { type: "enterPreview" }
	/** A button is down. Then only the press counts. */
	| { type: "press" }
	| { type: "openList"; list: OpenList }
	| { type: "closeList" }
	| { type: "closePreview" }
	| { type: "opened" | "closed" };

const CARD_MS = 400;
const LINE_MS = 300;
/** From one option to the next. The pointer can go over an option on its way to the view. */
const NEXT_OPTION_MS = 150;
/** Enough to go over the space to the preview. From a list, the way is longer. */
const CLOSE_MS = 250;
const CLOSE_FROM_LIST_MS = 500;

export const NOTHING: Pointing = {
	over: null,
	list: null,
	preview: null,
	opens: null,
	closes: null,
};

/** What this source opens. A line and a name with more links have a list for it. */
function previewOf(source: Source, anchor: Element): OpenPreview | null {
	const only = (target: LinkTarget): OpenPreview => ({
		source,
		target,
		stepId: target.stepId,
		anchor,
	});
	switch (source.kind) {
		case "card":
			return { source, target: null, stepId: source.stepId, anchor };
		case "option":
			return only(source.target);
		case "line":
			return null;
		case "label":
		case "name": {
			const [first, ...others] = source.targets;
			return first && others.length === 0 ? only(first) : null;
		}
	}
}

const isSame = (a: OpenPreview, b: OpenPreview | null | undefined): boolean =>
	b?.source.kind === a.source.kind &&
	b.stepId === a.stepId &&
	b.anchor === a.anchor;

const closing = ({ closes, list }: Pointing): Pointing["closes"] =>
	closes ?? { ms: list ? CLOSE_FROM_LIST_MS : CLOSE_MS };

function enter(
	state: Pointing,
	{ source, anchor, canOpen }: Extract<PointingEvent, { type: "enter" }>,
): Pointing {
	const { list, preview } = state;
	const next = previewOf(source, anchor);
	const on = (opens: Pointing["opens"], closes: Pointing["closes"]) =>
		state.over === source && state.opens === opens && state.closes === closes
			? state
			: { ...state, over: source, opens, closes };
	if (next && isSame(next, preview)) return on(null, null);
	// The linked line is between an open list and a preview above it.
	const isOnTheWay =
		list !== null && (source.kind === "option" || source.kind === "line");
	const closes = preview && !isOnTheWay ? closing(state) : null;
	const isNextOption = list !== null && preview !== null;
	// Each move on an option starts its time again, so only a pointer that rests changes it.
	const isWaiting =
		next !== null &&
		state.opens !== null &&
		isSame(next, state.opens.preview) &&
		!(canOpen && isNextOption);
	if (!isWaiting && (!next || !canOpen)) return on(null, closes);
	if (isWaiting) return on(state.opens, closes);
	const ms =
		source.kind === "card" ? CARD_MS : isNextOption ? NEXT_OPTION_MS : LINE_MS;
	return on({ preview: next, ms }, closes);
}

export function point(state: Pointing, event: PointingEvent): Pointing {
	const closed = { preview: null, opens: null, closes: null };
	switch (event.type) {
		case "enter":
			return enter(state, event);
		case "leave":
			return {
				...state,
				over: null,
				opens: null,
				closes: state.preview && closing(state),
			};
		case "enterPreview":
			return { ...state, over: null, opens: null, closes: null };
		case "press":
		case "closePreview":
			return { ...state, ...closed };
		case "closed":
			// The pointer can rest on the next card already, whose preview still waits.
			return { ...state, preview: null, closes: null };
		case "openList":
			return { ...state, ...closed, over: null, list: event.list };
		case "closeList":
			return NOTHING;
		case "opened":
			return {
				...state,
				...closed,
				preview: state.opens?.preview ?? state.preview,
			};
	}
}

export interface PointingStore {
	get(): Pointing;
	send(event: PointingEvent): void;
	subscribe(listener: () => void): () => void;
	/** Ends the timers. */
	end(): void;
}

/** Outside the React state, so that a move of the pointer does not draw the diff again. */
export function createPointing(over: Source | null = null): PointingStore {
	let state: Pointing = { ...NOTHING, over };
	let openTimer: ReturnType<typeof setTimeout> | undefined;
	let closeTimer: ReturnType<typeof setTimeout> | undefined;
	const listeners = new Set<() => void>();
	const send = (event: PointingEvent) => {
		const before = state;
		state = point(state, event);
		if (state === before) return;
		if (state.opens !== before.opens) {
			clearTimeout(openTimer);
			if (state.opens)
				openTimer = setTimeout(() => send({ type: "opened" }), state.opens.ms);
		}
		if (state.closes !== before.closes) {
			clearTimeout(closeTimer);
			if (state.closes)
				closeTimer = setTimeout(
					() => send({ type: "closed" }),
					state.closes.ms,
				);
		}
		for (const listener of listeners) listener();
	};
	return {
		get: () => state,
		send,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		end() {
			clearTimeout(openTimer);
			clearTimeout(closeTimer);
		},
	};
}

export const PointingContext = createContext<PointingStore | null>(null);

export function usePointingStore(): PointingStore {
	const store = useContext(PointingContext);
	if (!store) throw new Error("Links must be inside the Flows view");
	return store;
}

/**
 * Draws the part again only when its own answer changes. An answer that is an object must be
 * one of the state.
 */
export function usePointing<T>(select: (state: Pointing) => T): T {
	const store = usePointingStore();
	const read = () => select(store.get());
	return useSyncExternalStore(store.subscribe, read, read);
}

/** What the screen is about now: the pointer, or else what is open. */
function focusOf({ over, preview, list }: Pointing): {
	/** Null for a card. */
	line: string | null;
	stepIds: readonly string[];
} | null {
	const source = over ?? preview?.source;
	const idsOf = (targets: readonly LinkTarget[]) =>
		targets.map(({ stepId }) => stepId);
	if (!source) return list && { line: list.line, stepIds: idsOf(list.targets) };
	switch (source.kind) {
		case "card":
			return { line: null, stepIds: [source.stepId] };
		case "option":
			return { line: source.line, stepIds: [source.target.stepId] };
		default:
			return { line: source.line, stepIds: idsOf(source.targets) };
	}
}

/** A line or a name is strong when it belongs to the card or the link in focus. */
export function isStrong(
	state: Pointing,
	line: string,
	targets: readonly LinkTarget[],
): boolean {
	const focus = focusOf(state);
	return (
		focus !== null &&
		(focus.line === null || focus.line === line) &&
		targets.some(({ stepId }) => focus.stepIds.includes(stepId))
	);
}

/** The linked steps of the line in focus. Their cards glow. */
export function glowing(state: Pointing): readonly string[] {
	const focus = focusOf(state);
	return focus?.line != null ? focus.stepIds : [];
}

export const isGlowing = (state: Pointing, stepId: string): boolean =>
	glowing(state).includes(stepId);

export const isOnCard = (state: Pointing, stepId: string): boolean => {
	const focus = focusOf(state);
	return focus?.line === null && focus.stepIds.includes(stepId);
};

/** The source of a whole line, or of one name on it. */
export const sourceOfLine = (
	links: LineLinks,
	name: number | null,
): Extract<Source, { line: string; targets: unknown }> => {
	const named = links.names.find(({ start }) => start === name);
	return named
		? { kind: "name", line: links.id, targets: named.targets }
		: { kind: "line", line: links.id, targets: links.targets };
};
