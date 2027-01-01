import {
	ChevronDown,
	ChevronsUpDown,
	ChevronUp,
	Columns2,
	Diff,
	Eye,
	EyeOff,
	type LucideIcon,
	Pilcrow,
	Rows3,
	Search,
	Tag,
} from "lucide-react";
import type { ReactNode, Ref } from "react";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { IconButton } from "../components/IconButton";
import { Input } from "../components/ui/input";
import {
	SegmentedToggleGroup,
	SegmentedToggleGroupItem,
} from "../components/ui/toggle-group";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "../components/ui/tooltip";
import type { DiffMode } from "./types";
import type { FindBox } from "./use-find";

export type FileViewMode = "rendered" | "diff";
type FileScope = "whole-file" | "diff-only";

interface Choice<Value extends string> {
	value: Value;
	onChange: (value: Value) => void;
}

interface DiffHeaderProps {
	ref?: Ref<HTMLElement>;
	path: string;
	/** Makes the path a button. */
	onOpenPath?: () => void;
	/** The changed lines that the view is about. */
	counts: Pick<ParsedFileDiff, "insertions" | "deletions">;
	/** Each control that is not set does not show. */
	find?: FindBox;
	markdownView?: Choice<FileViewMode>;
	layout?: Choice<DiffMode>;
	scope?: Choice<FileScope>;
	onTagFile?: () => void;
	comments?: { areCollapsed: boolean; onToggle: () => void };
	/** At the end of the first row. */
	controls: ReactNode;
	/** The last row of the header. */
	children?: ReactNode;
}

/** The path, the counts and the controls of one file diff. It stays in sight. */
export function DiffHeader({
	ref,
	path,
	onOpenPath,
	counts: { insertions, deletions },
	find,
	markdownView,
	layout,
	scope,
	onTagFile,
	comments,
	controls,
	children,
}: DiffHeaderProps) {
	const commentsLabel = comments?.areCollapsed
		? "Expand all comments"
		: "Collapse all comments";
	return (
		<header
			ref={ref}
			className="sticky top-0 z-20 flex min-w-0 flex-wrap items-center gap-2 border-b bg-card/95 px-4 py-2 backdrop-blur"
		>
			<h2 className="min-w-0 flex-1 truncate font-mono text-sm font-medium">
				{onOpenPath ? <PathButton path={path} onOpen={onOpenPath} /> : path}
			</h2>
			<div className="flex shrink-0 items-center gap-2 text-xs tabular-nums">
				<span className="text-success">+{insertions}</span>
				<span className="text-destructive">−{deletions}</span>
			</div>
			<div className="flex min-w-0 max-w-full flex-1 flex-nowrap items-center justify-end-safe gap-2 overflow-x-auto">
				{find ? <FindControl find={find} /> : null}
				{markdownView ? (
					<IconChoice
						label="Markdown view"
						options={[
							{ value: "rendered", label: "Rendered", Icon: Pilcrow },
							{ value: "diff", label: "Raw", Icon: Diff },
						]}
						{...markdownView}
					/>
				) : null}
				{layout ? (
					<IconChoice
						label="Diff layout"
						options={[
							{ value: "inline", label: "Inline", Icon: Rows3 },
							{ value: "side-by-side", label: "Side by side", Icon: Columns2 },
						]}
						{...layout}
					/>
				) : null}
				{scope ? (
					<IconChoice
						label="File scope"
						options={[
							{ value: "whole-file", label: "Full file", Icon: Eye },
							{ value: "diff-only", label: "Diff only", Icon: EyeOff },
						]}
						{...scope}
					/>
				) : null}
				{onTagFile ? (
					<IconButton
						label="Tag whole file"
						tooltip="Add this whole file to the active chat context"
						onClick={onTagFile}
					>
						<Tag aria-hidden />
					</IconButton>
				) : null}
				{comments ? (
					<IconButton label={commentsLabel} onClick={comments.onToggle}>
						<ChevronsUpDown aria-hidden />
					</IconButton>
				) : null}
			</div>
			{controls}
			{children}
		</header>
	);
}

/** The folders shrink first, so the file name stays readable. */
function PathButton({ path, onOpen }: { path: string; onOpen: () => void }) {
	const nameStart = path.lastIndexOf("/") + 1;
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<button
						type="button"
						aria-label={`Open ${path} in Code`}
						className="flex max-w-full rounded outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
						onClick={onOpen}
					/>
				}
			>
				<span className="shrink-[999] truncate">
					{path.slice(0, nameStart)}
				</span>
				<span className="truncate">{path.slice(nameStart)}</span>
			</TooltipTrigger>
			<TooltipContent className="flex-col items-start gap-0.5">
				<span className="font-medium">Open in Code</span>
				<span className="break-all">{path}</span>
			</TooltipContent>
		</Tooltip>
	);
}

/** One of a few options, as icons with a tooltip. */
function IconChoice<Value extends string>({
	label,
	options,
	value,
	onChange,
}: Choice<Value> & {
	label: string;
	options: readonly { value: Value; label: string; Icon: LucideIcon }[];
}) {
	return (
		<SegmentedToggleGroup
			multiple={false}
			value={[value]}
			onValueChange={([next]) => {
				const option = options.find((each) => each.value === next);
				if (option) onChange(option.value);
			}}
			aria-label={label}
		>
			{options.map(({ value: own, label, Icon }) => (
				<Tooltip key={own}>
					<TooltipTrigger
						render={
							<SegmentedToggleGroupItem
								value={own}
								aria-label={label}
								aria-pressed={own === value}
								data-state={own === value ? "on" : "off"}
							>
								<Icon aria-hidden />
								<span className="sr-only">{label}</span>
							</SegmentedToggleGroupItem>
						}
					/>
					<TooltipContent>{label}</TooltipContent>
				</Tooltip>
			))}
		</SegmentedToggleGroup>
	);
}

function FindControl({
	find: { inputRef, query, setQuery, count, hasMatches, navigate },
}: {
	find: FindBox;
}) {
	return (
		<div
			className="flex h-8 w-56 min-w-0 max-w-full shrink items-center overflow-hidden rounded-3xl border border-border bg-input/50 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30"
			data-find-control=""
		>
			<div className="relative min-w-0 flex-1">
				<Search
					className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground"
					aria-hidden
				/>
				<Input
					ref={inputRef}
					type="text"
					className="h-8 w-full min-w-0 rounded-none border-0 bg-transparent pl-8 text-sm shadow-none focus-visible:ring-0"
					placeholder="Find in file…"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") {
							event.preventDefault();
							navigate(event.shiftKey ? -1 : 1);
						} else if (event.key === "Escape") {
							event.preventDefault();
							setQuery("");
							event.currentTarget.blur();
						}
					}}
					aria-label="Find in file"
				/>
			</div>
			{count !== null ? (
				<span
					className="flex shrink-0 items-center gap-0.5 pr-1 whitespace-nowrap"
					data-find-navigation=""
				>
					<span
						className="text-xs tabular-nums text-muted-foreground"
						aria-live="polite"
						data-find-count=""
					>
						{count}
					</span>
					<IconButton
						label="Previous match"
						size="icon-xs"
						tooltip="Previous match (Shift+Enter)"
						disabled={!hasMatches}
						onClick={() => navigate(-1)}
					>
						<ChevronUp aria-hidden />
					</IconButton>
					<IconButton
						label="Next match"
						size="icon-xs"
						tooltip="Next match (Enter)"
						disabled={!hasMatches}
						onClick={() => navigate(1)}
					>
						<ChevronDown aria-hidden />
					</IconButton>
				</span>
			) : null}
		</div>
	);
}

/**
 * Publishes the height of the sticky file header, which changes with the file
 * summary and with wrapping. Scroll targets and the floating agent panel use it
 * to stay clear of the header.
 */
function publishHeight(header: HTMLElement, { style }: HTMLElement) {
	let frame = 0;
	const publish = () => {
		// Zero while Overview hides the diff.
		if (header.offsetHeight > 0)
			style.setProperty("--diff-header-height", `${header.offsetHeight}px`);
		else style.removeProperty("--diff-header-height");
	};
	// In the next frame: the write resizes the floating panel, which has its own
	// observer, and the browser reports a resize loop if both run in one frame.
	const observer = new ResizeObserver(() => {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(publish);
	});
	observer.observe(header);
	return () => {
		cancelAnimationFrame(frame);
		observer.disconnect();
		style.removeProperty("--diff-header-height");
	};
}

/** For one of several files on a page. Each one keeps its own height. */
export const publishToSection = (header: HTMLElement | null) =>
	header?.parentElement
		? publishHeight(header, header.parentElement)
		: undefined;

/** For what is above the code of the open view. */
export const publishToPage = (header: HTMLElement | null) =>
	header ? publishHeight(header, document.documentElement) : undefined;
