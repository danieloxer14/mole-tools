import { cn } from "cn";
import { Check, MessageSquare } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Kbd } from "../components/ui/kbd";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "../components/ui/tooltip";
import { IMPORTANCE_BG_CLASS, type ImportanceScore } from "../importance";
import { useFlowsContext } from "./context";
import type { StepStatus, StepView } from "./model";

/** A soft light around a card. It is outside, so the card keeps its edge and borders. */
export const LINK_GLOW =
	"shadow-[0_0_0_1px_var(--link-glow),0_0_9px_3px_var(--link-glow)]";

/** The border of a step: gray where Back goes, orange when viewed, brighter for both. */
export const stepBorder = (isLast: boolean, isViewed: boolean) =>
	cn(
		isLast && "border-came-from ring-1 ring-came-from",
		isViewed && "border-viewed",
		isLast && isViewed && "border-viewed-last ring-viewed-last",
	);

export const fileName = (path: string): string =>
	path.split("/").at(-1) ?? path;

/** Puts a tooltip on one element. `shortcut` is the key that does the same. */
export function WithHint({
	hint,
	shortcut,
	children,
}: {
	hint: ReactNode;
	shortcut?: string;
	children: ReactElement;
}) {
	return (
		<Tooltip>
			<TooltipTrigger render={children} />
			<TooltipContent>
				<span>{hint}</span>
				{shortcut ? <Kbd>{shortcut}</Kbd> : null}
			</TooltipContent>
		</Tooltip>
	);
}

export function StepName({ step }: { step: StepView }) {
	return (
		<>
			<span className="font-normal text-muted-foreground tabular-nums">
				{step.label}
			</span>{" "}
			{step.step.title}
		</>
	);
}

/** A button with the number and title of a step. It opens that step. */
export function StepLink({ step }: { step: StepView }) {
	const { move } = useFlowsContext();
	return (
		<Button
			type="button"
			variant="link"
			size="xs"
			className="h-auto min-w-0 max-w-full shrink justify-start px-0 text-left whitespace-normal"
			onClick={() => move({ type: "open", stepId: step.id })}
		>
			{step.label} {step.step.title}
		</Button>
	);
}

/** The importance as the left edge of the element around it. */
export function ImportanceEdge({ score }: { score: ImportanceScore }) {
	return (
		<span
			aria-hidden
			className={`absolute inset-y-0 left-0 w-1 ${IMPORTANCE_BG_CLASS[score]}`}
		/>
	);
}

/** Drafts and discussions on the step. Nothing when there are none. */
export function CommentCount({ status }: { status: StepStatus }) {
	const count = status.drafts + status.discussions;
	if (count === 0) return null;
	return (
		<Badge variant="outline" aria-label={`${count} comments`}>
			<MessageSquare aria-hidden />
			{count}
		</Badge>
	);
}

/** A page with only a message. */
export function Centered({ children }: { children: ReactNode }) {
	return (
		<div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center text-sm">
			{children}
		</div>
	);
}

export function ViewedMark({
	className = "size-3.5 shrink-0",
}: {
	className?: string;
}) {
	return <Check role="img" aria-label="Viewed" className={className} />;
}
