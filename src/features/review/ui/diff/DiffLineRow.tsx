import { MessageSquarePlus, Tag } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, useCallback } from "react";
import type { DiffLine } from "../../../../shared/diff-parse";
import { type FindRender, lineTextMatches } from "../components/find";
import type { DiffDragRow, DragAction } from "../components/line-drag";
import { Button } from "../components/ui/button";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "../components/ui/tooltip";
import type { ContestableImportanceSpan } from "../importance";
import type { TextRange } from "../word-diff";
import {
	CodeHighlight,
	type HighlightedCode,
	lineHighlight,
} from "./code-highlight";
import { ImportanceStrip } from "./ImportanceStrip";
import type { ContestImportanceHandler, DiffMode, LineMark } from "./types";

type DragStart = (action: DragAction, event: MouseEvent<HTMLElement>) => void;

const LINE_ACTIONS = {
	tag: { Icon: Tag, words: "Tag line" },
	comment: { Icon: MessageSquarePlus, words: "Comment" },
};

/** With a drag, the press starts it, and the release does the action. */
function LineAction({
	action,
	isSmall,
	onAction,
	onDragStart,
}: {
	action: DragAction;
	/** Only the icon, with its words in a tooltip. */
	isSmall: boolean;
	onAction: () => void;
	onDragStart?: DragStart;
}) {
	const { Icon, words } = LINE_ACTIONS[action];
	const button = (
		<Button
			type="button"
			size={isSmall ? "icon-xs" : "xs"}
			aria-label={isSmall ? words : undefined}
			variant="secondary"
			{...(onDragStart
				? {
						onMouseDown: (event) => onDragStart(action, event),
						onKeyDown: (event) => {
							event.stopPropagation();
							if (event.key === "Enter" || event.key === " ") {
								event.preventDefault();
								onAction();
							}
						},
					}
				: {
						onClick: (event) => {
							event.stopPropagation();
							onAction();
						},
						onKeyDown: (event) => event.stopPropagation(),
					})}
		>
			<Icon aria-hidden />
			{isSmall ? null : words}
		</Button>
	);
	return isSmall ? (
		<Tooltip>
			<TooltipTrigger render={button} />
			<TooltipContent>{words}</TooltipContent>
		</Tooltip>
	) : (
		button
	);
}

function LineActions({
	isSmall,
	onTag,
	onComment,
	onDragStart,
}: {
	isSmall: boolean;
	onTag?: () => void;
	onComment?: () => void;
	onDragStart?: DragStart;
}) {
	if (!onTag && !onComment) return null;
	return (
		<span className="line-actions">
			{onTag ? (
				<LineAction
					action="tag"
					isSmall={isSmall}
					onAction={onTag}
					onDragStart={onDragStart}
				/>
			) : null}
			{onComment ? (
				<LineAction
					action="comment"
					isSmall={isSmall}
					onAction={onComment}
					onDragStart={onDragStart}
				/>
			) : null}
		</span>
	);
}

function NumberCell({
	number,
	isOwn = false,
	rating,
	onContest,
}: {
	number: number | null;
	isOwn?: boolean;
	rating?: ContestableImportanceSpan | null;
	onContest?: ContestImportanceHandler;
}) {
	return (
		<td className={rating ? "line-number importance-cell" : "line-number"}>
			{rating ? (
				<ImportanceStrip rating={rating} onContest={onContest} />
			) : null}
			{number ?? ""}
			{isOwn ? (
				// The styles show it only when the table has changes of others too.
				<span role="img" aria-label="In the open step" className="own-sign" />
			) : null}
		</td>
	);
}

const INTERACTIVE =
	"button, a, input, select, textarea, [role='button'], [contenteditable='true']";

/** The row is a button. A press on a control inside it is for that control. */
function selectProps(onSelect: (event: { shiftKey: boolean }) => void) {
	const isForControl = ({
		target,
		currentTarget,
	}: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) => {
		const control =
			target instanceof Element ? target.closest(INTERACTIVE) : null;
		return control !== null && control !== currentTarget;
	};
	return {
		"aria-label": "Select diff line",
		onClick: (event: MouseEvent<HTMLTableRowElement>) => {
			const isBetweenActions =
				event.target instanceof Element &&
				event.target.closest(".line-actions") !== null;
			if (!isBetweenActions && !isForControl(event)) onSelect(event);
		},
		onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => {
			if (isForControl(event)) return;
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				onSelect(event);
			}
		},
		role: "button" as const,
		tabIndex: 0,
	};
}

/** One line of the diff, in one or in two columns. */
export function DiffLineRow({
	line,
	isOwn,
	mark,
	changes,
	mode,
	language,
	highlightedCode,
	find,
	findId,
	onSelect,
	onTag,
	onComment,
	commentSide,
	selected,
	drag,
	onDragStart,
	rating,
	onContestImportance,
}: {
	line: DiffLine;
	isOwn?: boolean;
	mark?: LineMark;
	changes?: readonly TextRange[];
	mode: DiffMode;
	language: string;
	highlightedCode: HighlightedCode;
	find: FindRender;
	findId: string;
	onSelect?: (event: { shiftKey: boolean }) => void;
	onTag?: () => void;
	onComment?: () => void;
	/** The column that has the actions. */
	commentSide?: "new" | "old";
	selected: boolean;
	drag?: DiffDragRow;
	onDragStart?: DragStart;
	rating: ContestableImportanceSpan | null;
	onContestImportance?: ContestImportanceHandler;
}) {
	const { kind, oldLine, newLine, text } = line;
	const { registerRow } = find;
	const setRef = useCallback(
		(el: HTMLTableRowElement | null) => registerRow(findId, el),
		[registerRow, findId],
	);
	const code = (side: "new" | "old") => (
		<CodeHighlight
			text={text}
			language={language}
			changes={changes}
			names={side === "new" ? mark?.names : undefined}
			renderName={mark?.renderName}
			{...lineHighlight(
				highlightedCode,
				side,
				side === "old" ? oldLine : newLine,
			)}
		/>
	);
	const lineActions = (
		<LineActions
			isSmall={mark !== undefined}
			onTag={onTag}
			onComment={onComment}
			onDragStart={onDragStart}
		/>
	);
	// On a marked line, the controls have their own space.
	const actions = mark ? (
		<span className="link-tools">
			{lineActions}
			{mark.label}
		</span>
	) : (
		lineActions
	);
	const sideCell = (side: "new" | "old") => {
		const isEmpty = kind === (side === "old" ? "add" : "del");
		const isChange = kind === (side === "old" ? "del" : "add");
		const color = side === "old" ? "removed" : "added";
		return (
			<td className={`side-line ${isChange ? color : ""}`}>
				{isEmpty ? null : (
					<>
						{code(side)}
						{commentSide === side ? actions : null}
					</>
				)}
			</td>
		);
	};
	return (
		<tr
			ref={setRef}
			className={[
				`diff-line diff-line-${kind}`,
				lineTextMatches(text, find.query) ? "find-match" : "",
				find.currentId === findId ? "find-match-current" : "",
				...(isOwn === false ? ["other-line"] : []),
				...(mark ? ["link-line"] : []),
			].join(" ")}
			{...mark?.rowProps}
			{...(onSelect ? selectProps(onSelect) : {})}
			data-find-line={findId}
			data-selected={selected ? "true" : undefined}
			data-drag-hunk={drag?.hunkIndex}
			data-drag-side={drag?.side}
			data-drag-line={drag?.line}
		>
			{mode === "inline" ? (
				<>
					<NumberCell
						number={oldLine}
						rating={rating}
						onContest={onContestImportance}
					/>
					<NumberCell number={newLine} isOwn={isOwn} />
					<td className="line-text">
						<span className="line-prefix">
							{kind === "add" ? "+" : kind === "del" ? "−" : " "}
						</span>
						{code(newLine === null ? "old" : "new")}
						{actions}
					</td>
				</>
			) : (
				<>
					<NumberCell
						number={oldLine}
						isOwn={kind === "del" && isOwn}
						rating={kind === "add" ? null : rating}
						onContest={onContestImportance}
					/>
					{sideCell("old")}
					<NumberCell
						number={newLine}
						isOwn={kind === "add" && isOwn}
						rating={kind === "del" ? null : rating}
						onContest={onContestImportance}
					/>
					{sideCell("new")}
				</>
			)}
		</tr>
	);
}
