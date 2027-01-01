import { useCallback, useRef } from "react";
import { type Draft, isMarkdownSelection } from "../../state";
import {
	type MarkdownBlockRange,
	MarkdownDocument,
	type MarkdownRenderPolicy,
} from "../components/MarkdownDocument";
import { Alert } from "../components/ui/alert";
import { DraftCard } from "./Draft";
import type { CommentDraftActions, MarkdownBlockSelection } from "./types";

const FILE_POLICY: MarkdownRenderPolicy = { kind: "file" };

/** A Markdown file as a page, with its drafts below it. */
export function RenderedMarkdown({
	source,
	error,
	path,
	drafts,
	draftActions,
	onTagBlock,
	onCommentBlock,
}: {
	/** Null while it loads. */
	source: string | null;
	error: string | null;
	path: string;
	drafts: readonly Draft[];
	draftActions: CommentDraftActions;
	onTagBlock?: (selection: MarkdownBlockSelection) => void;
	onCommentBlock?: (selection: MarkdownBlockSelection) => void;
}) {
	const latest = useRef({ onTagBlock, onCommentBlock });
	latest.current = { onTagBlock, onCommentBlock };
	// The document draws again when one of these changes.
	const tagBlock = useCallback(
		(range: MarkdownBlockRange) =>
			latest.current.onTagBlock?.({ path, ...range }),
		[path],
	);
	const commentBlock = useCallback(
		(range: MarkdownBlockRange) =>
			latest.current.onCommentBlock?.({ path, ...range }),
		[path],
	);
	if (error) return <Alert variant="destructive">{error}</Alert>;
	if (source === null) return <p className="placeholder">Loading file...</p>;
	const markdownDrafts = drafts.filter(
		(draft) =>
			draft.filePath === path &&
			draft.status !== "posted" &&
			isMarkdownSelection(draft.selection),
	);
	return (
		<div className="min-w-0 max-w-full">
			<MarkdownDocument
				source={source}
				policy={FILE_POLICY}
				commentable
				onTagBlock={tagBlock}
				onCommentBlock={commentBlock}
			/>
			{markdownDrafts.length > 0 ? (
				<div>
					{markdownDrafts.map((draft) => (
						<DraftCard key={draft.id} draft={draft} actions={draftActions} />
					))}
				</div>
			) : null}
		</div>
	);
}
