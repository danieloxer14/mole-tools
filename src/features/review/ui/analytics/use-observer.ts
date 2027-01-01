import { createContext, useContext, useEffect, useMemo } from "react";
import type { Mode } from "../../analytics/events";
import type { Observations } from "../../analytics/observations";
import { apiUrl } from "../api-json";
import { type FlowsScreen, type HoverAction, Observer } from "./observer";
import { Sender } from "./sender";

const COUNT_MS = 1_000;

/** Null while the feature is off. Then nothing looks, and nothing is sent. */
export const ObserverContext = createContext<Observer | null>(null);

/** The one observer of the page. */
export function useObserver(token: string, isOn: boolean): Observer | null {
	const created = useMemo(
		() => (isOn && token ? createObserver(token) : null),
		[token, isOn],
	);
	useEffect(() => (created ? watchPage(created) : undefined), [created]);
	return created?.observer ?? null;
}

/** This component draws the diff of a file. */
export function useShownFile(file: string, isShown: boolean): void {
	const observer = useContext(ObserverContext);
	useEffect(
		() => (isShown ? observer?.showCode({ file }) : undefined),
		[observer, file, isShown],
	);
}

/** This component draws code of a step. */
export function useShownStep(stepId: string, isShown: boolean): void {
	const observer = useContext(ObserverContext);
	useEffect(
		() => (isShown ? observer?.showCode({ stepId }) : undefined),
		[observer, stepId, isShown],
	);
}

/** This component is the preview of a step. */
export function useHover(stepId: string, action: HoverAction): void {
	const observer = useContext(ObserverContext);
	useEffect(() => observer?.hover(stepId, action), [observer, stepId, action]);
}

/** Says which step is open. */
export function useFlowsScreen({
	buildId,
	stepId,
	groupId,
	flowId,
	openedBy,
	showsGraph,
}: Omit<FlowsScreen, "stepId"> & { stepId: string | null }): void {
	const observer = useContext(ObserverContext);
	useEffect(() => {
		observer?.showFlows(
			stepId === null
				? null
				: { buildId, stepId, groupId, flowId, openedBy, showsGraph },
		);
	}, [observer, buildId, stepId, groupId, flowId, openedBy, showsGraph]);
	useEffect(() => () => observer?.showFlows(null), [observer]);
}

interface Created {
	observer: Observer;
	sender: Sender;
}

function createObserver(token: string): Created {
	const url = apiUrl("/api/analytics", token);
	const hasFocus = () => document.hasFocus();
	const json = (body: Observations) => JSON.stringify(body);
	const sender = new Sender({
		hasFocus,
		post: async (body) => {
			const response = await fetch(url, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: json(body),
				keepalive: true,
			});
			if (!response.ok) throw new Error(`Analytics ${response.status}`);
		},
		postLast: (body) => void navigator.sendBeacon(url, json(body)),
	});
	const observer = new Observer({
		page: {
			now: () => performance.now(),
			isVisible: () => document.visibilityState === "visible",
			hasFocus,
		},
		time: () => Date.now(),
		scrollShare,
		send: (observation) => sender.send(observation),
		onView: (view) => sender.setView(view),
		storage: sessionStorage,
	});
	return { observer, sender };
}

/** Code is always in the page, before Flows. */
function scrollShare(mode: Mode): number | null {
	const box = document.querySelector(
		mode === "flows" ? ".flows-pane" : "[data-diff-scroll]",
	);
	if (!box || box.scrollHeight === 0) return null;
	return Math.min((box.scrollTop + box.clientHeight) / box.scrollHeight, 1);
}

/** A menu is outside of the app in the page, so a press there says nothing. */
function isInChat({ target }: Event): boolean | null {
	if (!(target instanceof Element) || !target.closest("#root")) return null;
	return target.closest("[data-agent-panel]") !== null;
}

const INPUTS = ["pointerdown", "keydown", "wheel", "touchmove"];

function watchPage({ observer, sender }: Created): () => void {
	const passive = { capture: true, passive: true };
	// Not `scroll`, because an answer that comes in scrolls the chat by itself.
	const onInput = (event: Event) => observer.input(isInChat(event));
	const onMove = () => observer.input(null);
	const onFront = () => observer.cameToFront();
	const onAway = () => observer.wentAway();
	const onVisibility = () =>
		document.visibilityState === "visible" ? onFront() : onAway();
	const onHide = () => {
		observer.leave();
		sender.sendLast();
	};
	for (const name of INPUTS) window.addEventListener(name, onInput, passive);
	window.addEventListener("pointermove", onMove, passive);
	window.addEventListener("focus", onFront);
	window.addEventListener("blur", onAway);
	document.addEventListener("visibilitychange", onVisibility);
	window.addEventListener("pagehide", onHide);
	const timer = setInterval(() => observer.count(), COUNT_MS);
	return () => {
		for (const name of INPUTS)
			window.removeEventListener(name, onInput, passive);
		window.removeEventListener("pointermove", onMove, passive);
		window.removeEventListener("focus", onFront);
		window.removeEventListener("blur", onAway);
		document.removeEventListener("visibilitychange", onVisibility);
		window.removeEventListener("pagehide", onHide);
		clearInterval(timer);
		observer.leave();
	};
}
