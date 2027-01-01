/** Where the preview goes. It never covers the linked line, and never the open list. */

/** The preview needs this height to be useful. */
const MIN_HEIGHT = 200;
export const MIN_WIDTH = 384;
/** To the edge of the pane. */
const PADDING = 8;
/** To the line and to the list. */
const GAP = 4;

export type Box = Pick<DOMRect, "top" | "bottom" | "left" | "right">;

export interface PreviewSpot {
	/** The preview stays in here, and scrolls when it needs more. */
	free: Box;
	/** The edge of `free` that it starts at. `none`: it starts at `y`. */
	from: "top" | "bottom" | "none";
	x: number;
	y: number;
}

const heightOf = ({ top, bottom }: Box) => bottom - top;
const highest = (boxes: readonly [Box, ...Box[]]): Box =>
	boxes.reduce((best, box) => (heightOf(box) > heightOf(best) ? box : best));
const isReadable = (box: Box) => heightOf(box) >= MIN_HEIGHT;

/** The space above and below a line. */
function around(pane: Box, line: Box) {
	const { left, right } = pane;
	return {
		above: { left, right, top: pane.top + PADDING, bottom: line.top - GAP },
		below: {
			left,
			right,
			top: line.bottom + GAP,
			bottom: pane.bottom - PADDING,
		},
	};
}

/**
 * For a card: beside it, and above, below or between the linked lines, where there is most
 * space. With no such line in sight, or with too little space, it can have the full height.
 */
export function spotForCard(
	pane: Box,
	card: Box,
	/** The linked lines in sight, from top to bottom. */
	lines: readonly Box[],
): PreviewSpot {
	const all = {
		...pane,
		left: pane.left,
		right: pane.right,
		top: pane.top + PADDING,
		bottom: pane.bottom - PADDING,
	};
	const bands = [...lines, null].map((line, index): Box => {
		const before = lines[index - 1];
		return {
			...all,
			top: before ? before.bottom + GAP : all.top,
			bottom: line ? line.top - GAP : all.bottom,
		};
	});
	const [first = all, ...others] = bands;
	const best = highest([first, ...others]);
	return {
		free: isReadable(best) ? best : all,
		from: "none",
		// The free part keeps it in the pane, on the side of the card.
		x: card.left < pane.left ? pane.left : pane.right,
		y: card.top,
	};
}

/**
 * For a name, a label or an option: below or above its line. With an open list, it is
 * directly below the list. With too little height there, it is above the line. It is beside
 * the list only when both are too low.
 */
export function spotForLine(
	pane: Box,
	line: Box,
	name: Box,
	list: Box | null,
): PreviewSpot {
	const { above, below } = around(pane, line);
	// On a line with two rows, the list can start below the first one.
	const isListBelow = list !== null && list.bottom > line.bottom;
	const isListAbove = list !== null && !isListBelow;
	const belowAll = isListBelow ? { ...below, top: list.bottom + GAP } : below;
	const aboveAll = isListAbove ? { ...above, bottom: list.top - GAP } : above;
	const best = highest([belowAll, aboveAll]);
	const beside = isListBelow ? below : above;
	const sides = list
		? [
				{ ...beside, right: Math.min(beside.right, list.left) },
				{ ...beside, left: Math.max(beside.left, list.right) },
			].filter(({ left, right }) => right - left >= MIN_WIDTH + 2 * PADDING)
		: [];
	const free =
		isListBelow && isReadable(belowAll)
			? belowAll
			: isReadable(best)
				? best
				: highest([best, ...sides]);
	const from = free.top >= line.bottom ? "top" : "bottom";
	return { free, from, x: name.left, y: free[from] };
}

/** The largest size, and the place for a size. */
export const roomIn = ({ free }: PreviewSpot) => ({
	width: free.right - free.left - 2 * PADDING,
	height: heightOf(free),
});
export function placeIn(
	{ free, from, x, y }: PreviewSpot,
	{ width, height }: { width: number; height: number },
): { left: number; top: number } {
	const inside = (value: number, first: number, last: number) =>
		Math.max(first, Math.min(value, last));
	return {
		left: inside(x, free.left + PADDING, free.right - PADDING - width),
		top:
			from === "bottom"
				? free.bottom - height
				: inside(y, free.top, free.bottom - height),
	};
}
