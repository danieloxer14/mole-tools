import { splitSourceLines } from "../../../../shared/diff-context";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { useShownFile } from "../analytics/use-observer";
import {
	DiffHeader,
	type FileViewMode,
	publishToPage,
} from "../diff/DiffHeader";
import { DiffTable } from "../diff/DiffTable";
import { discussionMatchesDiff } from "../diff/DiscussionCard";
import { RenderedMarkdown } from "../diff/RenderedMarkdown";
import type {
	ContestImportanceHandler,
	DiffComments,
	DiffMode,
	MarkdownBlockSelection,
} from "../diff/types";
import { useCollapsedDiff } from "../diff/use-collapsed-diff";
import { useCollapsedDiscussions } from "../diff/use-collapsed-discussions";
import { useFind } from "../diff/use-find";
import type { ContestableImportanceSpan } from "../importance";
import { FileSummary, type FileSummaryTexts } from "./FileSummary";
import { findMatches } from "./find";
import { Alert } from "./ui/alert";
import { Button } from "./ui/button";
import { ViewedCheckbox } from "./ViewedCheckbox";

export type { FileViewMode } from "../diff/DiffHeader";
export type {
	DiffLineSelection,
	DiffMode,
	MarkdownBlockSelection,
} from "../diff/types";

interface DiffViewProps extends DiffComments {
	file: ParsedFileDiff | null;
	mode: DiffMode;
	viewMode?: FileViewMode;
	largeFileLineThreshold: number;
	fileContents: string | null;
	fileContentsError: string | null;
	importance?: readonly ContestableImportanceSpan[];
	onContestImportance?: ContestImportanceHandler;
	summary?: Partial<FileSummaryTexts>;
	summaryOpen?: boolean;
	onSummaryOpenChange?: (open: boolean) => void;
	onModeChange: (mode: DiffMode) => void;
	wholeFile?: boolean;
	onWholeFileChange?: (
		wholeFile: boolean,
		sourceLineCount: number | null,
	) => void;
	onViewModeChange?: (mode: FileViewMode) => void;
	viewed?: boolean;
	onViewedChange?: (viewed: boolean) => void;
	onExpandDiff?: (file: ParsedFileDiff) => Promise<ParsedFileDiff | null>;
	onMarkdownTag?: (selection: MarkdownBlockSelection) => void;
	onMarkdownComment?: (selection: MarkdownBlockSelection) => void;
	findQuery?: string;
	onFindQueryChange?: (query: string) => void;
}

export function isMarkdownPath(path: string): boolean {
	return /\.(?:md|mdx)$/i.test(path);
}

export function defaultFileViewMode(file: ParsedFileDiff): FileViewMode {
	return file.status === "added" && isMarkdownPath(file.newPath ?? "")
		? "rendered"
		: "diff";
}

const PLACEHOLDER =
	"flex flex-col items-center gap-2 p-8 text-sm text-muted-foreground";

/** The diff of the open file in the Code view. */
export function DiffView({ file, ...props }: DiffViewProps) {
	return file ? (
		<FileDiff file={file} {...props} />
	) : (
		<section className={PLACEHOLDER}>
			Select changed file to inspect diff.
		</section>
	);
}

function FileDiff({
	file,
	mode,
	viewMode = "diff",
	largeFileLineThreshold,
	fileContents,
	fileContentsError,
	importance,
	onContestImportance,
	summary,
	summaryOpen = false,
	onSummaryOpenChange,
	onModeChange,
	wholeFile = false,
	onWholeFileChange,
	onViewModeChange,
	viewed = false,
	onViewedChange,
	onExpandDiff,
	onMarkdownTag,
	onMarkdownComment,
	findQuery,
	onFindQueryChange,
	...comments
}: DiffViewProps & { file: ParsedFileDiff }) {
	const { discussions = [], drafts = [], onFileTag } = comments;
	const collapsible = useCollapsedDiff(
		file,
		largeFileLineThreshold,
		onExpandDiff,
	);
	const shown = collapsible.file;
	const find = useFind({
		query: findQuery,
		onQueryChange: (query) => {
			onFindQueryChange?.(query);
			// A match in a closed diff has no row to go to.
			if (query.length > 0 && !collapsible.isOpen) collapsible.open();
		},
		matchesFor: (query) => findMatches(shown, fileContents, query, true),
	});
	const collapsedDiscussions = useCollapsedDiscussions(comments);
	const path = file.newPath ?? file.oldPath;
	const isMarkdown = isMarkdownPath(path ?? "");
	const isRendered = isMarkdown && viewMode === "rendered";
	const showsTable = !shown.binary && !isRendered;
	useShownFile(
		path ?? "",
		!showsTable || (collapsible.isOpen && collapsible.hasLines),
	);
	const discussionIds = discussions
		.filter((discussion) => discussionMatchesDiff(discussion, shown))
		.map(({ id }) => id);
	return (
		<section
			className="min-h-0 min-w-0 max-w-full flex-1 overflow-x-hidden overflow-y-auto"
			data-diff-scroll=""
		>
			<DiffHeader
				ref={publishToPage}
				path={path ?? "(unknown file)"}
				counts={file}
				find={showsTable ? find.box : undefined}
				markdownView={
					isMarkdown
						? {
								value: isRendered ? "rendered" : "diff",
								onChange: (value) => onViewModeChange?.(value),
							}
						: undefined
				}
				layout={
					isRendered ? undefined : { value: mode, onChange: onModeChange }
				}
				scope={
					file.status === "modified" && showsTable && file.hunks.length > 0
						? {
								value: wholeFile ? "whole-file" : "diff-only",
								onChange: (value) => {
									const isWhole = value === "whole-file";
									if (isWhole && !collapsible.isOpen) collapsible.open();
									onWholeFileChange?.(
										isWhole,
										fileContents === null
											? null
											: splitSourceLines(fileContents).length,
									);
								},
							}
						: undefined
				}
				onTagFile={onFileTag && path ? () => onFileTag(path) : undefined}
				comments={
					!isRendered && collapsible.isOpen && discussionIds.length > 0
						? {
								areCollapsed: discussionIds.every((id) =>
									collapsedDiscussions.ids.has(id),
								),
								onToggle: () => collapsedDiscussions.toggleAll(discussionIds),
							}
						: undefined
				}
				controls={
					<ViewedCheckbox
						title="Mark file viewed"
						viewed={viewed}
						onViewedChange={onViewedChange}
					/>
				}
			>
				{summary?.title ? (
					<FileSummary
						title={summary.title}
						why={summary.why}
						beforeAfter={summary.beforeAfter}
						notObvious={summary.notObvious}
						open={summaryOpen}
						onOpenChange={onSummaryOpenChange}
						// A full-width last row of the wrapping, padded header.
						className="-mx-4 -mb-2 min-w-0 basis-[calc(100%+2rem)] border-t px-4"
					/>
				) : null}
			</DiffHeader>
			{shown.binary ? (
				<p className={PLACEHOLDER}>
					Binary file; {file.insertions} additions, {file.deletions} deletions.
				</p>
			) : null}
			{isRendered && !shown.binary ? (
				<RenderedMarkdown
					source={fileContents}
					error={fileContentsError}
					path={path ?? ""}
					drafts={drafts}
					draftActions={comments}
					onTagBlock={onMarkdownTag}
					onCommentBlock={onMarkdownComment}
				/>
			) : fileContentsError ? (
				<Alert variant="destructive">{fileContentsError}</Alert>
			) : null}
			{showsTable && !collapsible.isOpen ? (
				<div className={PLACEHOLDER}>
					<p>
						{collapsible.isOverThreshold
							? `Large diff collapsed after ${largeFileLineThreshold} lines.`
							: "Diff contents unavailable for this file."}
					</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={collapsible.open}
					>
						Expand diff
					</Button>
				</div>
			) : null}
			{showsTable && collapsible.isOpen && !collapsible.hasLines ? (
				<div className={PLACEHOLDER}>
					{collapsible.isLoading ? (
						<p>Loading full diff...</p>
					) : collapsible.error ? (
						<Alert variant="destructive">{collapsible.error}</Alert>
					) : (
						<p>Diff contents unavailable for this file.</p>
					)}
				</div>
			) : null}
			{showsTable && collapsible.isOpen && collapsible.hasLines ? (
				<DiffTable
					file={shown}
					mode={mode}
					wholeFile={wholeFile}
					fileContents={fileContents}
					find={find.render}
					comments={comments}
					collapsedDiscussions={collapsedDiscussions}
					importance={importance}
					onContestImportance={onContestImportance}
				/>
			) : null}
			{(!isRendered || shown.binary) &&
			collapsible.startsClosed &&
			collapsible.isOpen ? (
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={collapsible.close}
				>
					Collapse diff
				</Button>
			) : null}
		</section>
	);
}
