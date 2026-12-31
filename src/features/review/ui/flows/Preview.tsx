import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { filePath } from "../../flows/step-lines";
import { CodeLines } from "./CodeLines";
import { useFlowsContext } from "./context";
import type { StepView } from "./model";
import { StepName } from "./parts";
import { type OpenPreview, usePointing, usePointingStore } from "./pointing";
import {
	type Box,
	MIN_WIDTH,
	placeIn,
	roomIn,
	spotForCard,
	spotForLine,
} from "./preview-spot";
import { findPlace } from "./step-code";
import { topIn } from "./use-arrival";

/** Some lines above the start stay in sight. */
const START_MARGIN = 60;

/**
 * The larger view of a linked step, over the open one. It draws the dark layer too, so the
 * layer cannot be there without it.
 */
export function Preview({ step: from }: { step: StepView }) {
	const { model } = useFlowsContext();
	const preview = usePointing((state) => state.preview);
	const step = preview && model.byId.get(preview.stepId);
	return step ? (
		<PreviewOf key={step.id} preview={preview} step={step} from={from} />
	) : null;
}

function PreviewOf({
	preview,
	step,
	from,
}: {
	preview: OpenPreview;
	step: StepView;
	from: StepView;
}) {
	const { pane, codeOf } = useFlowsContext();
	const store = usePointingStore();
	const view = useRef<HTMLDivElement>(null);
	const code = useRef<HTMLDivElement>(null);
	useSpot(view, pane, preview);
	const ends = from.links
		.filter(({ stepId }) => stepId === step.id)
		.map(({ other }) => other);
	const files = codeOf(step);
	const start = findPlace(files, [
		...(preview.target ? [preview.target.other] : []),
		...ends,
	]);
	useLayoutEffect(() => {
		const row = code.current?.querySelector("[data-start]");
		if (code.current && row)
			code.current.scrollTop = topIn(code.current, row) - START_MARGIN;
	}, []);
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			// An open list stays for one more Escape.
			event.preventDefault();
			event.stopPropagation();
			store.send({ type: "closePreview" });
		};
		window.addEventListener("keydown", onKeyDown, { capture: true });
		return () =>
			window.removeEventListener("keydown", onKeyDown, { capture: true });
	}, [store]);
	return (
		<>
			{pane.current
				? createPortal(
						<div
							aria-hidden
							className="link-shade"
							style={{
								top: pane.current.scrollTop,
								height: pane.current.clientHeight,
							}}
						/>,
						pane.current,
					)
				: null}
			{createPortal(
				<div
					ref={view}
					role="tooltip"
					data-preview={step.id}
					onPointerEnter={() => store.send({ type: "enterPreview" })}
					onPointerLeave={() => store.send({ type: "leave" })}
					className="fixed z-60 flex animate-in flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 duration-150 ease-out fade-in-0"
					style={{ minWidth: MIN_WIDTH }}
				>
					<p className="shrink-0 border-b px-3 py-2 text-sm font-medium">
						<StepName step={step} />
					</p>
					<div
						ref={code}
						data-link-active
						className="min-h-0 overflow-auto [scrollbar-width:thin]"
					>
						{files.flatMap(({ file, parts }) =>
							parts.map((part, index) => (
								<CodeLines
									key={`${filePath(file)} ${part.header}`}
									file={file}
									part={part}
									ends={ends}
									withNumbers
									header={index === 0 ? filePath(file) : "⋯"}
									start={start?.part === part ? start.index : undefined}
								/>
							)),
						)}
					</div>
				</div>,
				document.body,
			)}
		</>
	);
}

/** Puts the view in its place, before the user sees it and when its size changes. */
function useSpot(
	view: RefObject<HTMLElement | null>,
	pane: RefObject<HTMLElement | null>,
	{ source, anchor }: OpenPreview,
): void {
	const { kind } = source;
	useLayoutEffect(() => {
		const element = view.current;
		if (!element || !pane.current) return;
		const box = pane.current.getBoundingClientRect();
		const row = anchor.closest("tr");
		const spot =
			kind === "card" || !row
				? spotForCard(
						box,
						anchor.getBoundingClientRect(),
						strongLine(pane.current),
					)
				: spotForLine(
						box,
						row.getBoundingClientRect(),
						anchor.getBoundingClientRect(),
						kind === "option"
							? (document
									.querySelector("[data-link-list]")
									?.getBoundingClientRect() ?? null)
							: null,
					);
		const room = roomIn(spot);
		const place = () => {
			element.style.maxWidth = `${room.width}px`;
			element.style.maxHeight = `${room.height}px`;
			const { left, top } = placeIn(spot, {
				width: element.offsetWidth,
				height: element.offsetHeight,
			});
			element.style.left = `${left}px`;
			element.style.top = `${top}px`;
		};
		place();
		const size = new ResizeObserver(place);
		size.observe(element);
		return () => size.disconnect();
	}, [view, pane, anchor, kind]);
}

/** The first strong line that the user can see in the pane. */
function strongLine(pane: HTMLElement): Box | null {
	const view = pane.getBoundingClientRect();
	for (const row of pane.querySelectorAll(
		".link-line:has(.link-label[data-link-active])",
	)) {
		const { top, bottom, left, right } = row.getBoundingClientRect();
		// The header of a file stays at the top, over its lines.
		const header = row
			.closest("[data-diff-scroll]")
			?.querySelector("header")
			?.getBoundingClientRect();
		const shown = {
			left,
			right,
			top: Math.max(top, view.top, header?.bottom ?? 0),
			bottom: Math.min(bottom, view.bottom),
		};
		if (shown.bottom > shown.top) return shown;
	}
	return null;
}
