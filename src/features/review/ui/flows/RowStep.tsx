import { cn } from "cn";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { useFlowsContext } from "./context";
import type { StepView } from "./model";
import { ImportanceEdge, StepName, ViewedMark, WithHint } from "./parts";
import { isSideTrip } from "./place";

/** Brings the current step into sight in its row, which has `data-step-row`. */
export function useCurrentInSight(
	current: number | string,
): RefObject<HTMLButtonElement | null> {
	const button = useRef<HTMLButtonElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: A new step must come into view.
	useEffect(() => {
		const list = button.current?.closest("[data-step-row]");
		if (!button.current || !list) return;
		// Not `scrollIntoView`: it also scrolls the app around this list.
		const box = button.current.getBoundingClientRect();
		const listBox = list.getBoundingClientRect();
		list.scrollLeft +=
			box.left - listBox.left - (listBox.width - box.width) / 2;
		list.scrollTop += box.top - listBox.top - (listBox.height - box.height) / 2;
	}, [current]);
	return button;
}

/** One step in the row of a tab. */
export function RowStep({
	step,
	buttonRef,
	hint,
	footer,
	details,
	isWhole = false,
	className,
	children,
	onOpen,
}: {
	step: StepView;
	/** Only the current step has it. */
	buttonRef: RefObject<HTMLButtonElement | null> | null;
	/** More text for the tooltip. */
	hint?: ReactNode;
	/** A small line below the text. It has no room for the viewed mark. */
	footer?: ReactNode;
	/** More about the step, between the text and the footer. */
	details?: ReactNode;
	/** The text is not cut. */
	isWhole?: boolean;
	className?: string;
	children: ReactNode;
	onOpen: () => void;
}) {
	const { status, place, placeContent } = useFlowsContext();
	const { importance, viewed } = status.get(step.id) ?? {};
	const isCurrent = buttonRef !== null;
	const isAway = isSideTrip(place, placeContent);
	return (
		<WithHint
			hint={
				<>
					<StepName step={step} />
					{hint}
				</>
			}
		>
			<button
				ref={buttonRef}
				type="button"
				aria-current={isCurrent ? "step" : undefined}
				className={cn(
					"relative flex h-full min-w-0 flex-1 items-center gap-1 overflow-hidden rounded-md border py-1 pr-2 pl-3 text-left leading-tight outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/40",
					isCurrent && "border-primary ring-1 ring-primary",
					isCurrent && !isAway && "bg-accent font-medium",
					isCurrent && isAway && "border-dashed ring-0",
					className,
				)}
				onClick={onOpen}
			>
				{importance ? <ImportanceEdge score={importance.score} /> : null}
				<span
					className={cn(
						!isWhole && "line-clamp-2",
						footer ? "shrink-0" : "flex-1",
					)}
				>
					<span className="font-normal text-muted-foreground tabular-nums">
						{step.label}
					</span>{" "}
					{viewed && footer ? (
						<ViewedMark className="mr-0.5 inline size-2.5 align-[-1px]" />
					) : null}
					{children}
				</span>
				{details}
				{footer ? (
					<span className="flex w-full items-center font-normal text-muted-foreground">
						{footer}
					</span>
				) : viewed ? (
					<ViewedMark />
				) : null}
			</button>
		</WithHint>
	);
}
