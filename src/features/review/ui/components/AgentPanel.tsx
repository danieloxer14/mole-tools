import { cn } from "cn";
import { Bot, CircleCheck, Loader2, TriangleAlert } from "lucide-react";
import type { ReactNode, Ref } from "react";
import type { ChatKind } from "../../state";
import { chatLabel } from "./ChatPane";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

/** Names of the chats in each state, over every chat of the review. */
export interface AgentActivity {
	failed: readonly string[];
	finished: readonly string[];
	running: readonly string[];
}

const LAYOUT_CLASS_NAME =
	"grid grid-cols-[auto_var(--right-column-width)] grid-rows-[minmax(0,1fr)]";
/** Starts below the sticky file header, whose height DiffView publishes. */
const OVERLAY_CLASS_NAME =
	"fixed right-4 bottom-4 z-30 h-[min(40rem,calc(100dvh-6.875rem-var(--diff-header-height,3.125rem)))] overflow-hidden rounded-xl border shadow-xl";

/**
 * Holds the splitter and the chat. Both stay mounted and laid out at one width
 * in every mode, so the draft, the transcript scroll position and a running
 * answer survive. Unless docked, the panel is out of flow and cannot move the
 * review. Collapsed uses `inert`, because messages have a transition that would
 * keep them on screen for a moment with `visibility: hidden`.
 */
export function AgentPanel({
	open,
	floating,
	children,
}: {
	open: boolean;
	floating: boolean;
	children: ReactNode;
}) {
	const mode = open ? (floating ? "floating" : "docked") : "collapsed";
	return (
		<div
			className={cn(
				LAYOUT_CLASS_NAME,
				mode === "docked" ? "h-full min-h-0" : OVERLAY_CLASS_NAME,
				mode === "collapsed" && "opacity-0",
			)}
			data-agent-panel={mode}
			inert={mode === "collapsed"}
		>
			{children}
		</div>
	);
}

/** Sorts the chats by state. `ended` and `failed` hold chat ids. */
export function agentActivity(
	chats: readonly { id: string; title: string; kind?: ChatKind }[],
	busy: readonly string[],
	ended: ReadonlySet<string>,
	failed: ReadonlySet<string>,
): AgentActivity {
	const activity = {
		failed: [] as string[],
		finished: [] as string[],
		running: [] as string[],
	};
	const counts: Record<ChatKind, number> = { review: 0, "one-pager": 0 };
	for (const chat of chats) {
		const kind = chat.kind ?? "review";
		const label = chatLabel(chat, counts[kind]++);
		const name = kind === "one-pager" ? `One pager, ${label}` : label;
		if (busy.includes(chat.id)) activity.running.push(name);
		else if (ended.has(chat.id))
			activity[failed.has(chat.id) ? "failed" : "finished"].push(name);
	}
	return activity;
}

export function agentActivityText({
	failed,
	finished,
	running,
}: AgentActivity): string {
	const parts: string[] = [];
	if (failed.length > 0)
		parts.push(
			failed.length === 1
				? `Failed: ${failed[0]}`
				: `${failed.length} chats failed`,
		);
	if (finished.length > 0)
		parts.push(
			finished.length === 1
				? `Answer ready: ${finished[0]}`
				: `${finished.length} answers ready`,
		);
	if (running.length > 0)
		parts.push(
			running.length === 1
				? `In progress: ${running[0]}`
				: `${running.length} in progress`,
		);
	return parts.join(" · ");
}

/** Opens the collapsed panel and shows what its chats are doing. */
export function AgentPanelButton({
	activity,
	onOpen,
	ref,
}: {
	activity: AgentActivity;
	onOpen: () => void;
	ref?: Ref<HTMLButtonElement>;
}) {
	const text = agentActivityText(activity);
	const label = text ? `Open agent panel. ${text}` : "Open agent panel";
	return (
		<>
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							ref={ref}
							type="button"
							variant="ghost"
							size="sm"
							className="min-w-8 px-2"
							aria-label={label}
							onClick={onOpen}
						>
							<Bot aria-hidden />
							{activity.running.length > 0 ? (
								<Loader2
									className="animate-spin"
									data-agent-state="running"
									aria-hidden
								/>
							) : null}
							{activity.finished.length > 0 ? (
								<CircleCheck
									className="text-success"
									data-agent-state="finished"
									aria-hidden
								/>
							) : null}
							{activity.failed.length > 0 ? (
								<TriangleAlert
									className="text-destructive"
									data-agent-state="failed"
									aria-hidden
								/>
							) : null}
						</Button>
					}
				/>
				<TooltipContent>{label}</TooltipContent>
			</Tooltip>
			<span className="sr-only" role="status">
				{text}
			</span>
		</>
	);
}
