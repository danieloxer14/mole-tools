import type { ComponentProps, ReactNode } from "react";
import type { HostDiscussion } from "../../../../ports/git-host";
import type { Draft } from "../../state";
import type { CommentDraftProps } from "../components/CommentDraft";
import type { FromChatContext } from "../from-chat";
import type { ContestableImportanceSpan } from "../importance";
import type { TextRange } from "../word-diff";

export type DiffMode = "inline" | "side-by-side";

export interface DiffLineSelection {
	path: string;
	side: "new" | "old";
	startLine: number;
	endLine: number;
	hunk: string;
}

/** Selection for a Tag/Comment action anchored to a rendered-markdown block. */
export interface MarkdownBlockSelection {
	path: string;
	startLine: number;
	endLine: number;
	quote: string;
}
export type ContestImportanceHandler = (
	span: ContestableImportanceSpan,
	restoreFocusTarget: HTMLButtonElement,
) => void;

export interface LineDecoration {
	/** True for a change that the view is about, false for another change. */
	isOwn?: boolean;
	mark?: LineMark;
}

/** A line that the view points out. */
export interface LineMark {
	/** The names that it is about, in the order of the line. */
	names: readonly TextRange[];
	/** Draws one of them. `code` is the name with its colours. */
	renderName: (name: TextRange, code: ReactNode) => ReactNode;
	/** Always visible, at the end of the line. */
	label: ReactNode;
	/** For the row of the line. */
	rowProps: Omit<ComponentProps<"tr">, "ref" | "className" | "children">;
}

export interface CommentDraftActions {
	onCancelDraft?: CommentDraftProps["onCancel"];
	onEditDraft?: CommentDraftProps["onEdit"];
	onSendDraft?: CommentDraftProps["onSend"];
	onRetryDraft?: CommentDraftProps["onRetry"];
	fromChat?: FromChatContext;
}

/** The comments and tags of a review, for any diff of it. */
export interface DiffComments extends CommentDraftActions {
	discussions?: readonly HostDiscussion[];
	onExplainDiscussion?: (discussionId: string) => void;
	explainDisabled?: boolean;
	collapsedDiscussionIds?: readonly string[];
	onCollapsedDiscussionIdsChange?: (ids: string[]) => void;
	drafts?: readonly Draft[];
	onLineSelection?: (selection: DiffLineSelection) => void;
	onCommentSelection?: (selection: DiffLineSelection) => void;
	onFileTag?: (path: string) => void;
}
