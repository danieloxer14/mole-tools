import {
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useState,
} from "react";

interface HiddenTabs {
	/** The tabs that show less than half of their name. */
	ids: readonly string[];
	/** Something is cut at this side. */
	isCutLeft: boolean;
	isCutRight: boolean;
}
const NONE: HiddenTabs = { ids: [], isCutLeft: false, isCutRight: false };
/** The faded edge of the box, so the open tab is never below it. */
const EDGE = 32;

/**
 * Keeps the open tab in sight in a box that scrolls, and says which tabs are not. Each tab
 * has its ID in `data-tab`.
 */
export function useHiddenTabs(
	box: RefObject<HTMLElement | null>,
	openId: string | null,
	/** Changes when a tab gets another width. */
	content: unknown,
) {
	const [hidden, setHidden] = useState(NONE);
	const measure = useCallback(() => {
		const element = box.current;
		if (!element) return;
		const view = element.getBoundingClientRect();
		const { scrollLeft, clientWidth, scrollWidth } = element;
		const next: HiddenTabs = {
			ids: [...element.querySelectorAll<HTMLElement>("[data-tab]")].flatMap(
				(tab) => {
					const { left, right } = tab.getBoundingClientRect();
					const middle = (left + right) / 2;
					return middle < view.left || middle > view.right
						? [tab.dataset.tab ?? ""]
						: [];
				},
			),
			isCutLeft: scrollLeft > 1,
			isCutRight: scrollLeft + clientWidth < scrollWidth - 1,
		};
		setHidden((now) =>
			now.isCutLeft === next.isCutLeft &&
			now.isCutRight === next.isCutRight &&
			now.ids.join() === next.ids.join()
				? now
				: next,
		);
	}, [box]);
	const showOpen = useCallback(() => {
		const element = box.current;
		const tab =
			openId && element?.querySelector(`[data-tab=${JSON.stringify(openId)}]`);
		if (!element || !tab) return;
		// Not `scrollIntoView`: it also scrolls the app around this box.
		const view = element.getBoundingClientRect();
		const { left, right } = tab.getBoundingClientRect();
		if (left < view.left + EDGE) element.scrollLeft += left - view.left - EDGE;
		else if (right > view.right - EDGE)
			element.scrollLeft += right - view.right + EDGE;
	}, [box, openId]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: The content decides the widths.
	useLayoutEffect(() => {
		showOpen();
		measure();
	}, [showOpen, measure, content]);
	useEffect(() => {
		if (!box.current) return;
		const size = new ResizeObserver(() => {
			showOpen();
			measure();
		});
		size.observe(box.current);
		return () => size.disconnect();
	}, [box, showOpen, measure]);
	return { hidden, onScroll: measure };
}
