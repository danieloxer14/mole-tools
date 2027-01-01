import {
	ChevronDown,
	CircleCheck,
	CircleDot,
	Loader2,
	Sparkles,
} from "lucide-react";
import type { HostDiscussion } from "../../../../ports/git-host";
import {
	type DiffLine,
	type ParsedFileDiff,
	positionInFile,
} from "../../../../shared/diff-parse";
import { CommentMarkdown } from "../components/CommentMarkdown";
import { Button } from "../components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "../components/ui/collapsible";

function discussionPositionLabel(position: HostDiscussion["position"]): string {
	if (!position) return "General discussion";
	const side = position.newLine !== null ? "new" : "old";
	const line = position.newLine ?? position.oldLine;
	return `${side}:${line ?? "unknown"}`;
}

/**
 * First non-blank line of the first non-system note body — the single-line
 * preview shown while a discussion is collapsed.
 */
function discussionPreview(discussion: HostDiscussion): string {
	const note = discussion.notes.find(
		(candidate) => !candidate.system && candidate.body.trim().length > 0,
	);
	for (const line of (note?.body ?? "").split("\n")) {
		const trimmed = line.trim();
		if (trimmed.length > 0) return trimmed;
	}
	return "";
}

export function DiscussionCard({
	discussion,
	collapsed,
	onToggleCollapse,
	onExplainDiscussion,
	explainDisabled,
}: {
	discussion: HostDiscussion;
	collapsed: boolean;
	onToggleCollapse: () => void;
	onExplainDiscussion?: (discussionId: string) => void;
	explainDisabled?: boolean;
}) {
	const expanded = !collapsed;
	const preview = discussionPreview(discussion);
	const firstNote =
		discussion.notes.find((note) => !note.system) ?? discussion.notes[0];
	const author = firstNote?.author ?? "Discussion";
	return (
		<Collapsible
			className="min-w-0 max-w-full overflow-hidden rounded-md border border-l-2 bg-card shadow-xs data-[resolved=true]:border-l-success data-[resolved=false]:border-l-warning"
			data-collapsed={collapsed ? "true" : "false"}
			data-discussion-id={discussion.id}
			data-resolved={discussion.resolved ? "true" : "false"}
			open={expanded}
			onOpenChange={(open) => {
				if (open !== expanded) onToggleCollapse();
			}}
			render={<article />}
		>
			<header className="flex min-w-0 flex-wrap items-center gap-2 p-3">
				<CollapsibleTrigger
					aria-label={`${expanded ? "Collapse" : "Expand"} discussion`}
					aria-controls={`discussion-body-${discussion.id}`}
					render={
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							className="group"
						/>
					}
				>
					<ChevronDown
						className="transition-transform duration-200 ease-out group-data-[panel-open]:rotate-0 -rotate-90"
						aria-hidden
					/>
				</CollapsibleTrigger>
				{discussion.resolved ? (
					<CircleCheck className="size-4 text-success" aria-hidden />
				) : (
					<CircleDot className="size-4 text-warning" aria-hidden />
				)}
				<span className="min-w-0 max-w-full shrink-0 break-words whitespace-normal text-sm font-medium [overflow-wrap:anywhere]">
					{author}
				</span>
				{expanded ? (
					<>
						<span className="min-w-0 flex-1 break-words whitespace-normal text-xs text-muted-foreground [overflow-wrap:anywhere]">
							{discussionPositionLabel(discussion.position)}
						</span>
						{onExplainDiscussion ? (
							<div
								className="flex min-w-0 shrink-0 items-center gap-1"
								data-action-group="discussion-actions"
							>
								<Button
									type="button"
									variant="default"
									size="xs"
									data-action="explain"
									disabled={explainDisabled}
									aria-busy={explainDisabled ? "true" : undefined}
									onClick={() => onExplainDiscussion(discussion.id)}
								>
									{explainDisabled ? (
										<Loader2 className="animate-spin" aria-hidden />
									) : (
										<Sparkles aria-hidden />
									)}
									Explain
								</Button>
							</div>
						) : null}
					</>
				) : (
					<span
						className="min-w-0 flex-1 break-words whitespace-normal text-xs text-muted-foreground italic [overflow-wrap:anywhere]"
						title={preview.length > 0 ? preview : undefined}
					>
						{preview}
					</span>
				)}
			</header>
			<CollapsibleContent
				keepMounted
				id={`discussion-body-${discussion.id}`}
				className="min-w-0 max-w-full space-y-2 px-3 pb-3"
			>
				<div className="min-w-0 max-w-full divide-y">
					{discussion.notes.length > 0 ? (
						discussion.notes.map((note) => (
							<div
								className={`min-w-0 max-w-full py-2 text-sm${note.system ? " opacity-70" : ""}`}
								key={note.id}
							>
								<CommentMarkdown body={note.body} />
							</div>
						))
					) : (
						<p className="py-2 text-sm">No discussion notes.</p>
					)}
				</div>
			</CollapsibleContent>
		</Collapsible>
	);
}

export function discussionMatchesLine(
	discussion: HostDiscussion,
	file: ParsedFileDiff,
	line: DiffLine,
): boolean {
	const position = discussion.position;
	if (!position) return false;
	if (position.newLine !== null && position.oldLine !== null) {
		return (
			file.newPath !== null &&
			file.oldPath !== null &&
			position.newPath === file.newPath &&
			position.oldPath === file.oldPath &&
			position.newLine === line.newLine &&
			position.oldLine === line.oldLine
		);
	}
	return (
		(position.newPath === file.newPath &&
			position.newLine !== null &&
			position.newLine === line.newLine) ||
		(positionInFile(position, file) &&
			position.oldLine !== null &&
			position.oldLine === line.oldLine)
	);
}

export function discussionMatchesDiff(
	discussion: HostDiscussion,
	file: ParsedFileDiff,
): boolean {
	return file.hunks.some((hunk) =>
		hunk.lines.some((line) => discussionMatchesLine(discussion, file, line)),
	);
}
