import { useRef, useState } from "react";
import { Button } from "../components/ui/button";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "../components/ui/tooltip";
import {
	type ContestableImportanceSpan,
	IMPORTANCE_BG_CLASS,
	importanceTitle,
} from "../importance";
import type { ContestImportanceHandler } from "./types";

function focusNextTabbableAfter(element: HTMLElement): void {
	const tabbables = Array.from(
		document.querySelectorAll<HTMLElement>(
			'a[href], area[href], button, input, select, textarea, iframe, object, embed, summary, audio[controls], video[controls], [contenteditable="true"], [tabindex]',
		),
	).filter(
		(candidate) =>
			candidate.tabIndex >= 0 &&
			!candidate.matches(":disabled") &&
			!candidate.closest("[hidden], [inert], [aria-hidden='true']"),
	);
	const index = tabbables.indexOf(element);
	tabbables[index + 1]?.focus();
}

export function ImportanceStrip({
	rating,
	onContest,
}: {
	rating: ContestableImportanceSpan;
	onContest?: ContestImportanceHandler;
}) {
	const triggerRef = useRef<HTMLButtonElement>(null);
	const contestButtonRef = useRef<HTMLButtonElement>(null);
	const [tooltipOpen, setTooltipOpen] = useState(false);
	const closeOnFocusLeave = (nextTarget: EventTarget | null) => {
		if (
			nextTarget !== triggerRef.current &&
			nextTarget !== contestButtonRef.current
		) {
			setTooltipOpen(false);
		}
	};
	const openContest = () => {
		const restoreFocusTarget = triggerRef.current;
		if (restoreFocusTarget) onContest?.(rating, restoreFocusTarget);
	};

	return (
		<TooltipProvider delay={0}>
			<Tooltip
				open={tooltipOpen}
				onOpenChange={(open) => {
					setTooltipOpen(open);
					if (!open && document.activeElement === contestButtonRef.current)
						triggerRef.current?.focus();
				}}
			>
				<TooltipTrigger
					render={
						<button
							ref={triggerRef}
							type="button"
							aria-label={`${importanceTitle(rating.score)}: ${rating.reason}`}
							className={`importance-strip ${IMPORTANCE_BG_CLASS[rating.score]} focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring`}
							onKeyDown={(event) => {
								if (
									event.key !== "Tab" ||
									event.shiftKey ||
									!onContest ||
									contestButtonRef.current === null
								) {
									return;
								}
								event.preventDefault();
								contestButtonRef.current.focus();
							}}
							onBlur={(event) => closeOnFocusLeave(event.relatedTarget)}
						/>
					}
				/>
				<TooltipContent
					sideOffset={0}
					className="flex-col items-stretch gap-0.5"
				>
					<div className="flex items-start justify-between gap-2">
						<span className="font-medium">{importanceTitle(rating.score)}</span>
						{onContest ? (
							<Button
								type="button"
								size="xs"
								variant="secondary"
								className="-mr-1 shrink-0"
								ref={contestButtonRef}
								onClick={(event) => {
									event.stopPropagation();
									openContest();
								}}
								onKeyDown={(event) => {
									if (event.key === "Escape") {
										event.preventDefault();
										event.stopPropagation();
										triggerRef.current?.focus();
										return;
									}
									event.stopPropagation();
									if (event.key === "Enter") {
										event.preventDefault();
										openContest();
									} else if (event.key === " ") {
										event.preventDefault();
									} else if (event.key === "Tab") {
										event.preventDefault();
										if (event.shiftKey) {
											triggerRef.current?.focus();
										} else {
											setTooltipOpen(false);
											if (triggerRef.current)
												focusNextTabbableAfter(triggerRef.current);
										}
									}
								}}
								onBlur={(event) => closeOnFocusLeave(event.relatedTarget)}
								onKeyUp={(event) => {
									if (event.key !== " ") return;
									event.preventDefault();
									event.stopPropagation();
									openContest();
								}}
							>
								Contest
							</Button>
						) : null}
					</div>
					<span>{rating.reason}</span>
				</TooltipContent>
			</Tooltip>
		</TooltipProvider>
	);
}
