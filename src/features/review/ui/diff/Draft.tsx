import type { DiffLine, ParsedFileDiff } from "../../../../shared/diff-parse";
import { type Draft, isMarkdownSelection } from "../../state";
import { CommentDraft } from "../components/CommentDraft";
import type { CommentDraftActions } from "./types";

/** One draft, with the actions of the review. */
export function DraftCard({
	draft,
	actions: { onCancelDraft, onEditDraft, onSendDraft, onRetryDraft, fromChat },
}: {
	draft: Draft;
	actions: CommentDraftActions;
}) {
	return (
		<CommentDraft
			draft={draft}
			onCancel={(id) => onCancelDraft?.(id)}
			onEdit={(id, body) => onEditDraft?.(id, body)}
			onSend={(id) => onSendDraft?.(id)}
			onRetry={(id) => onRetryDraft?.(id)}
			fromChat={
				fromChat && {
					availability: fromChat.availability,
					generation: fromChat.generations[draft.id],
					onGenerate: fromChat.onGenerate,
					onStop: fromChat.onStop,
				}
			}
		/>
	);
}

/** Whether the draft shows below this line, which is the last one of its range. */
export function draftEndsAt(
	{ selection, filePath }: Draft,
	file: ParsedFileDiff,
	line: DiffLine,
): boolean {
	if (isMarkdownSelection(selection)) return false;
	const isOld = selection.side === "old";
	return (
		(isOld ? file.oldPath : file.newPath) === filePath &&
		(isOld ? line.oldLine : line.newLine) === selection.endLine
	);
}
