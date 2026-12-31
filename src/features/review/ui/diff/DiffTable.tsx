import { ChevronsUpDown, Minus } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import {
	type ContextGap,
	diffContextGaps,
	type HiddenLines,
	splitSourceLines,
} from "../../../../shared/diff-context";
import {
	type DiffHunk,
	type DiffLine,
	type ParsedFileDiff,
	sidePath,
} from "../../../../shared/diff-parse";
import type { FindRender } from "../components/find";
import { diffDragRange, isRowInDiffDrag } from "../components/line-drag";
import { Button } from "../components/ui/button";
import { useDiffDrag } from "../components/use-diff-drag";
import {
	type ContestableImportanceSpan,
	indexedDiffLineImportance,
	lineImportanceMap,
} from "../importance";
import { useCodeHighlights } from "./code-highlight";
import { DiffLineRow } from "./DiffLineRow";
import { DiscussionCard, discussionMatchesLine } from "./DiscussionCard";
import { DraftCard, draftEndsAt } from "./Draft";
import { type DiffRow, diffRows, type LineRow, linePlaces } from "./diff-rows";
import type {
	ContestImportanceHandler,
	DiffComments,
	DiffLineSelection,
	DiffMode,
	LineDecoration,
} from "./types";
import type { CollapsedDiscussions } from "./use-collapsed-discussions";
import { type OpenedGaps, useOpenedGaps } from "./use-opened-gaps";

interface LinePoint {
	side: "new" | "old";
	line: number;
}

function pointOf({ kind, oldLine, newLine }: DiffLine): LinePoint | null {
	const side = kind === "del" ? "old" : "new";
	const line = side === "old" ? oldLine : newLine;
	return line === null ? null : { side, line };
}

/** The lines of a file diff, with their comments, tags and scores. */
export function DiffTable({
	file,
	parts = file.hunks,
	decorate,
	titleOf,
	mode,
	fileContents,
	wholeFile,
	find,
	comments,
	collapsedDiscussions,
	importance,
	onContestImportance,
}: {
	/** The full diff of the file. */
	file: ParsedFileDiff;
	/** The hunks to show, when the table shows only parts of the diff. */
	parts?: readonly DiffHunk[];
	/** What the view around the table knows about a line. */
	decorate?: (line: DiffLine) => LineDecoration;
	/** In place of the header of a part. */
	titleOf?: (part: DiffHunk) => ReactNode;
	mode: DiffMode;
	fileContents: string | null;
	wholeFile: boolean;
	find: FindRender;
	comments: Omit<
		DiffComments,
		"collapsedDiscussionIds" | "onCollapsedDiscussionIdsChange"
	>;
	collapsedDiscussions: CollapsedDiscussions;
	importance?: readonly ContestableImportanceSpan[];
	onContestImportance?: ContestImportanceHandler;
}) {
	const {
		discussions = [],
		drafts = [],
		onLineSelection,
		onCommentSelection,
	} = comments;
	const { hunks } = file;
	const path = file.newPath ?? file.oldPath ?? "";
	const language = path.split(".").pop() ?? "text";
	const columns = mode === "side-by-side" ? 4 : 3;
	const highlightedCode = useCodeHighlights(file, fileContents, language);
	const importanceByLine = useMemo(
		() => (importance ? lineImportanceMap(importance, hunks) : null),
		[hunks, importance],
	);
	const places = useMemo(() => linePlaces(hunks), [hunks]);
	const sourceLines = useMemo(
		() => (fileContents === null ? null : splitSourceLines(fileContents)),
		[fileContents],
	);
	const lineCount =
		file.status === "deleted" ? null : (sourceLines?.length ?? null);
	const gaps = useMemo(
		() => diffContextGaps(hunks, lineCount, parts),
		[hunks, lineCount, parts],
	);
	const openedGaps = useOpenedGaps(wholeFile);
	const rows = diffRows({
		file,
		parts,
		places,
		gaps,
		sourceLines,
		openedIn: openedGaps.openedIn,
		wholeFile,
		showsAll: find.forceContext,
	});

	/** The first line of a range. The next press selects up to its line. */
	const [anchor, setAnchor] = useState<(LinePoint & { hunk: string }) | null>(
		null,
	);
	const [range, setRange] = useState<DiffLineSelection | null>(null);
	const clearSelection = () => {
		setAnchor(null);
		setRange(null);
	};
	const selectionFor = (
		{ side, line }: LinePoint,
		hunk: string,
		endLine = line,
	): DiffLineSelection => ({
		path: sidePath(file, side) ?? path,
		side,
		startLine: Math.min(line, endLine),
		endLine: Math.max(line, endLine),
		hunk,
	});
	const { drag, start: startDrag } = useDiffDrag({
		onCommit: (action, origin, end) => {
			const hunk = hunks[origin.hunkIndex]?.header;
			if (hunk === undefined) return;
			const { startLine, endLine } = diffDragRange(origin, end);
			clearSelection();
			const commit = action === "tag" ? onLineSelection : onCommentSelection;
			commit?.(
				selectionFor({ side: origin.side, line: startLine }, hunk, endLine),
			);
		},
	});
	const selectLine = (point: LinePoint, hunk: string, isShift: boolean) => {
		if (
			anchor?.hunk === hunk &&
			anchor.side === point.side &&
			(isShift || anchor.line !== point.line)
		) {
			const selection = selectionFor(anchor, hunk, point.line);
			onLineSelection?.(selection);
			setRange(selection);
			setAnchor(null);
		} else {
			setRange(null);
			setAnchor({ ...point, hunk });
		}
	};

	/** The block of rows with the end of the selected range. */
	const rangeBlock = range
		? rows.find(
				(row): row is LineRow =>
					row.kind === "line" &&
					row.place?.hunk.header === range.hunk &&
					(range.side === "new" ? row.line.newLine : row.line.oldLine) ===
						range.endLine,
			)?.block
		: undefined;
	const rangeRow =
		rangeBlock === undefined
			? undefined
			: rows.findLast((row) => row.kind === "line" && row.block === rangeBlock);

	const renderLine = ({ line, place, hunkHeader: hunk, findId }: LineRow) => {
		const point = pointOf(line);
		const { isOwn, mark } = decorate?.(line) ?? {};
		const dragRow =
			place && point ? { hunkIndex: place.hunkIndex, ...point } : undefined;
		const isAnchor =
			place !== null &&
			point !== null &&
			anchor?.hunk === hunk &&
			anchor.side === point.side &&
			anchor.line === point.line;
		const lineDiscussions = place
			? discussions.filter((each) => discussionMatchesLine(each, file, line))
			: [];
		const lineDrafts = place
			? drafts.filter(
					(draft) =>
						draft.status !== "posted" && draftEndsAt(draft, file, line),
				)
			: [];
		return (
			<>
				<DiffLineRow
					line={line}
					isOwn={isOwn}
					mark={mark}
					changes={place?.changes}
					mode={mode}
					language={language}
					highlightedCode={highlightedCode}
					find={find}
					findId={findId}
					selected={
						isAnchor ||
						(dragRow !== undefined &&
							drag !== null &&
							isRowInDiffDrag(dragRow, drag))
					}
					drag={dragRow}
					onDragStart={
						dragRow
							? (action, event) => startDrag(action, dragRow, event)
							: undefined
					}
					commentSide={point?.side}
					onTag={
						point && onLineSelection
							? () => {
									onLineSelection(selectionFor(point, hunk));
									clearSelection();
								}
							: undefined
					}
					onComment={
						place && point && onCommentSelection
							? () => onCommentSelection(selectionFor(point, hunk))
							: undefined
					}
					onSelect={
						place && onLineSelection
							? ({ shiftKey }) => {
									if (point) selectLine(point, hunk, shiftKey);
								}
							: undefined
					}
					rating={
						place && importanceByLine
							? indexedDiffLineImportance(importanceByLine, line)
							: null
					}
					onContestImportance={onContestImportance}
				/>
				{lineDiscussions.length + lineDrafts.length > 0 ? (
					<tr className="inline-comment-row">
						<td className="min-w-0 max-w-full" colSpan={columns}>
							{lineDiscussions.map((discussion) => (
								<DiscussionCard
									key={discussion.id}
									discussion={discussion}
									collapsed={collapsedDiscussions.ids.has(discussion.id)}
									onToggleCollapse={() =>
										collapsedDiscussions.toggle(discussion.id)
									}
									onExplainDiscussion={comments.onExplainDiscussion}
									explainDisabled={comments.explainDisabled}
								/>
							))}
							{lineDrafts.map((draft) => (
								<DraftCard key={draft.id} draft={draft} actions={comments} />
							))}
						</td>
					</tr>
				) : null}
			</>
		);
	};
	const renderRow = (row: DiffRow): ReactNode => {
		switch (row.kind) {
			case "line":
				return renderLine(row);
			case "header":
				return (
					<tr className="hunk-header">
						<td colSpan={columns}>
							{titleOf?.(row.hunk) ?? <span>{row.hunk.header}</span>}
						</td>
					</tr>
				);
			case "gap":
				return (
					<tr className="expand-context-row">
						<td colSpan={columns}>
							<GapButtons
								gap={row.gap}
								hidden={row.hidden}
								openedGaps={openedGaps}
							/>
						</td>
					</tr>
				);
			case "no-source":
				return (
					<tr className="inter-hunk-context">
						<td colSpan={columns}>
							Context source unavailable for lines {row.gap.newStart}-
							{row.gap.newEnd}.
						</td>
					</tr>
				);
		}
	};
	return (
		<table
			className={`diff-table ${
				mode === "inline" ? "diff-inline" : "side-by-side"
			} w-full max-w-full`}
		>
			<colgroup>
				{mode === "side-by-side" ? (
					<>
						<col className="diff-line-number-column" />
						<col className="diff-side-column" />
						<col className="diff-line-number-column" />
						<col className="diff-side-column" />
					</>
				) : (
					<>
						<col className="diff-line-number-column" />
						<col className="diff-line-number-column" />
						<col className="diff-inline-column" />
					</>
				)}
			</colgroup>
			<tbody>
				{rows.map((row) => (
					<Fragment key={row.key}>
						{renderRow(row)}
						{range && row === rangeRow ? (
							<tr className="selection-comment-row animate-in fade-in slide-in-from-top-1 duration-200 ease-out">
								<td className="min-w-0 max-w-full" colSpan={columns}>
									<span>
										Selected {range.side} lines {range.startLine}-
										{range.endLine}
									</span>
									{onCommentSelection ? (
										<Button
											type="button"
											size="sm"
											onClick={() => onCommentSelection(range)}
										>
											Add comment
										</Button>
									) : null}
								</td>
							</tr>
						) : null}
					</Fragment>
				))}
			</tbody>
		</table>
	);
}

/** Shows or hides the lines that the diff leaves out. */
function GapButtons({
	gap,
	hidden,
	openedGaps: { open, openAll, close },
}: {
	gap: ContextGap;
	hidden: HiddenLines | null;
	openedGaps: OpenedGaps;
}) {
	if (hidden === null)
		return (
			<Button
				type="button"
				variant="ghost"
				size="xs"
				onClick={() => close(gap)}
			>
				<Minus aria-hidden />
				Hide lines {gap.newStart}-{gap.newEnd}
			</Button>
		);
	return (
		<>
			<Button type="button" variant="ghost" size="xs" onClick={() => open(gap)}>
				<ChevronsUpDown aria-hidden />
				Expand lines {hidden.startLine}-{hidden.endLine}
				{hidden.changes > 0
					? `, with ${hidden.changes} other changed ${hidden.changes === 1 ? "line" : "lines"}`
					: null}
			</Button>
			{gap.position !== "between" ? (
				<Button
					type="button"
					variant="ghost"
					size="xs"
					onClick={() => openAll(gap)}
				>
					<ChevronsUpDown aria-hidden />
					Expand all
				</Button>
			) : null}
		</>
	);
}
