import type { ReactElement } from "react";
import {
	IMPORTANCE_BG_CLASS,
	type ImportanceRating,
	importanceTitle,
} from "../importance";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const CIRCLE = "size-2.5 shrink-0 rounded-full";

/** Shows the score and its reason for a button that only has the colour. */
export function ImportanceTooltip({
	rating,
	children,
}: {
	rating: ImportanceRating;
	children: ReactElement<{ "aria-label"?: string }>;
}) {
	const title = importanceTitle(rating.score);
	return (
		<Tooltip>
			<TooltipTrigger
				aria-label={`${title}: ${rating.reason}`}
				render={children}
			/>
			<TooltipContent className="flex-col items-start gap-0.5">
				<span className="font-medium">{title}</span>
				<span>{rating.reason}</span>
			</TooltipContent>
		</Tooltip>
	);
}

/**
 * The colour of an importance score. The tooltip has the score and the reason.
 * `inButton` is for a circle inside another button, which cannot hold a button.
 */
export function ImportanceCircle({
	rating,
	inButton = false,
}: {
	rating: ImportanceRating;
	inButton?: boolean;
}) {
	const colour = IMPORTANCE_BG_CLASS[rating.score];
	if (inButton)
		return (
			<span
				role="img"
				aria-label={importanceTitle(rating.score)}
				className={`${CIRCLE} ${colour}`}
			/>
		);
	return (
		<ImportanceTooltip rating={rating}>
			<button
				type="button"
				className={`${CIRCLE} appearance-none border-0 p-0 ${colour}`}
			/>
		</ImportanceTooltip>
	);
}
