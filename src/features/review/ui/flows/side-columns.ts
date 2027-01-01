import { type ComponentProps, type CSSProperties, useState } from "react";
import { z } from "zod";
import type { ReviewColumn } from "../column-resize";
import type { ReviewSplitter } from "../components/ReviewSplitter";
import { useSplitterResize } from "../use-splitter-resize";

const WIDTHS_KEY = "flows-columns";
const DEFAULT_WIDTH = 300;
const MIN_WIDTH = 200;
const MAX_WIDTH = 640;
const KEY_STEP = 20;

const clamp = (width: number) =>
	Math.round(Math.min(Math.max(width, MIN_WIDTH), MAX_WIDTH));
const WidthSchema = z.number().transform(clamp).catch(DEFAULT_WIDTH);
const WidthsSchema = z
	.object({ left: WidthSchema, right: WidthSchema })
	.catch({ left: DEFAULT_WIDTH, right: DEFAULT_WIDTH });

/** The widths of the two sides. The user changes them with a splitter. */
export function useSideColumns() {
	const [widths, setWidths] = useState(() =>
		WidthsSchema.parse(
			JSON.parse(sessionStorage.getItem(WIDTHS_KEY) ?? "null"),
		),
	);
	const resize = (column: ReviewColumn, width: number) => {
		const next = { ...widths, [column]: clamp(width) };
		setWidths(next);
		sessionStorage.setItem(WIDTHS_KEY, JSON.stringify(next));
	};
	const handlers = useSplitterResize(resize);
	const splitterProps = (
		column: ReviewColumn,
	): ComponentProps<typeof ReviewSplitter> => ({
		"aria-valuemin": MIN_WIDTH,
		"aria-valuemax": MAX_WIDTH,
		"aria-valuenow": widths[column],
		onPointerDown: (event) =>
			handlers.onPointerDown(event, column, widths[column]),
		onPointerMove: handlers.onPointerMove,
		onPointerUp: handlers.onPointerEnd,
		onPointerCancel: handlers.onPointerEnd,
		onLostPointerCapture: handlers.onLostPointerCapture,
		onKeyDown: ({ key }) => {
			const direction = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
			if (direction !== 0)
				resize(
					column,
					widths[column] + direction * KEY_STEP * (column === "left" ? 1 : -1),
				);
		},
	});
	const style: CSSProperties & Record<"--left" | "--right", string> = {
		"--left": `${widths.left}px`,
		"--right": `${widths.right}px`,
	};
	return { style, splitterProps };
}
