import { Check, MessageSquare } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Badge } from "../components/ui/badge";
import { Kbd } from "../components/ui/kbd";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "../components/ui/tooltip";
import { IMPORTANCE_BG_CLASS, type ImportanceScore } from "../importance";
import type { StepStatus, StepView } from "./model";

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

export function ViewedMark() {
	return <Check role="img" aria-label="Viewed" className="size-3.5 shrink-0" />;
}
