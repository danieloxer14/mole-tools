import { type RefObject, useLayoutEffect } from "react";
import { placeKey } from "./model";
import type { PlaceState } from "./place";

/** Not `scrollIntoView`: it also scrolls the app around the pane. */
export const topIn = (pane: HTMLElement, element: Element): number =>
	element.getBoundingClientRect().top -
	pane.getBoundingClientRect().top +
	pane.scrollTop;

/** Events of a user who does something else than wait. */
const USER_EVENTS = ["wheel", "pointerdown", "keydown"] as const;

/**
 * Scrolls the pane one time for each visit: to the line of the link, to the test, or to
 * where the user was. Some lines come only with the source of their file, so it tries again
 * when the content grows, until the user does something.
 */
export function useArrival(
	pane: RefObject<HTMLElement | null>,
	{ visit, arrival, now }: PlaceState,
): void {
	// biome-ignore lint/correctness/useExhaustiveDependencies: Each visit sets the position once.
	useLayoutEffect(() => {
		const element = pane.current;
		if (!element) return;
		const find = (attribute: string, value: string | null) =>
			value === null
				? null
				: element.querySelector(`[${attribute}=${JSON.stringify(value)}]`);
		const observer = new ResizeObserver(() => arrive());
		const stop = () => {
			observer.disconnect();
			for (const event of USER_EVENTS) element.removeEventListener(event, stop);
		};
		const arrive = () => {
			const line = find(
				"data-link-line",
				arrival.line && placeKey(arrival.line),
			);
			const test = find("data-test", arrival.test);
			const top = line
				? topIn(element, line) - element.clientHeight / 3
				: test
					? topIn(element, test)
					: now.scroll;
			element.scrollTop = top;
			const isThere =
				(line !== null || arrival.line === null) &&
				Math.abs(element.scrollTop - Math.max(top, 0)) < 1;
			if (isThere) stop();
		};
		for (const event of USER_EVENTS) element.addEventListener(event, stop);
		for (const child of element.children) observer.observe(child);
		arrive();
		// The pressed button can be gone. Without this, the keyboard has no place.
		if (document.activeElement === document.body)
			element.focus({ preventScroll: true });
		return stop;
	}, [visit]);
}
