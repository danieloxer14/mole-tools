import { cn } from "cn";
import {
	type RefObject,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
} from "react";
import { createPortal } from "react-dom";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { filePath, withMoreLines } from "../../flows/step-lines";
import { useHover } from "../analytics/use-observer";
import { CodeLines } from "./CodeLines";
import { useFlowsContext } from "./context";
import { useFileSource } from "./file-source";
import { MembersElsewhere, MemberTitle } from "./MemberCode";
import {
	type MemberSection,
	type MemberSections,
	memberSections,
} from "./member-code";
import { placeKey, type StepView } from "./model";
import { StepName } from "./parts";
import { type OpenPreview, usePointing, usePointingStore } from "./pointing";
import {
	type Box,
	MIN_WIDTH,
	placeIn,
	roomIn,
	spotForCard,
	spotForLine,
} from "./preview-spot";
import { findPlace } from "./step-code";
import { topIn } from "./use-arrival";

/** Some lines above the start stay in sight. */
const START_MARGIN = 60;

/**
 * The larger view of a linked step, over the open one. It draws the dark layer too, so the
 * layer cannot be there without it.
 */
export function Preview({ step: from }: { step: StepView }) {
	const { model } = useFlowsContext();
	const preview = usePointing((state) => state.preview);
	const step = preview && model.byId.get(preview.stepId);
	return step ? (
		<PreviewOf key={step.id} preview={preview} step={step} from={from} />
	) : null;
}

function PreviewOf({
	preview,
	step,
	from,
}: {
	preview: OpenPreview;
	step: StepView;
	from: StepView;
}) {
	const { pane, codeOf } = useFlowsContext();
	const store = usePointingStore();
	const view = useRef<HTMLDivElement>(null);
	const code = useRef<HTMLDivElement>(null);
	useSpot(view, pane, preview);
	useHover(
		step.id,
		preview.source.kind === "card" ? "cardHover" : "inlineHover",
	);
	const ends = from.links
		.filter(({ stepId }) => stepId === step.id)
		.flatMap(({ other }) => other ?? []);
	const files = codeOf(step);
	const members = step.members.filter(({ member }) =>
		ends.some(
			(end) =>
				placeKey(end) === placeKey(member) &&
				end.startColumn === member.startColumn,
		),
	);
	const memberPaths = [...new Set(members.map(({ member }) => member.path))];
	const start = findPlace(files, [
		...(preview.target?.other ? [preview.target.other] : []),
		...ends,
	]);
	useLayoutEffect(() => {
		const element = code.current;
		if (!element) return;
		const goToStart = () => {
			const row = element.querySelector("[data-start]");
			if (row) element.scrollTop = topIn(element, row) - START_MARGIN;
		};
		goToStart();
		// The code of a member comes later, and leaves less room for the step.
		const size = new ResizeObserver(goToStart);
		size.observe(element);
		return () => size.disconnect();
	}, []);
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			// An open list stays for one more Escape.
			event.preventDefault();
			event.stopPropagation();
			store.send({ type: "closePreview" });
		};
		window.addEventListener("keydown", onKeyDown, { capture: true });
		return () =>
			window.removeEventListener("keydown", onKeyDown, { capture: true });
	}, [store]);
	return (
		<>
			{pane.current
				? createPortal(
						<div
							aria-hidden
							className="link-shade"
							style={{
								top: pane.current.scrollTop,
								height: pane.current.clientHeight,
							}}
						/>,
						pane.current,
					)
				: null}
			{createPortal(
				<div
					ref={view}
					role="tooltip"
					data-preview={step.id}
					onPointerEnter={() => store.send({ type: "enterPreview" })}
					onPointerLeave={() => store.send({ type: "leave" })}
					className="fixed z-60 flex animate-in flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 duration-150 ease-out fade-in-0"
					style={{ minWidth: MIN_WIDTH }}
				>
					<p className="shrink-0 border-b px-3 py-2 text-sm font-medium">
						<StepName step={step} />
					</p>
					<div
						ref={code}
						data-link-active
						className={cn(
							"overflow-auto [scrollbar-width:thin]",
							// The line of the link stays in sight above the code of its member.
							members.length > 0 ? "min-h-32" : "min-h-0",
						)}
					>
						{files.flatMap(({ file, parts }) =>
							parts.map((part, index) => (
								<CodeLines
									key={`${filePath(file)} ${part.header}`}
									file={file}
									part={part}
									ends={ends}
									withNumbers
									header={index === 0 ? filePath(file) : "⋯"}
									start={start?.part === part ? start.index : undefined}
								/>
							)),
						)}
					</div>
					{memberPaths.map((path) => (
						<PreviewMembers
							key={path}
							step={step}
							{...memberSections(members, path, { showAll: true })}
						/>
					))}
				</div>,
				document.body,
			)}
		</>
	);
}

/**
 * The code behind the members where the link ends. It has its own part below the step, so
 * both are in sight.
 */
function PreviewMembers({
	step,
	sections,
	elsewhere,
}: MemberSections & { step: StepView }) {
	const { diff, codeOf } = useFlowsContext();
	const isThere = ({ path, startLine }: MemberSection) =>
		findPlace(codeOf(step), [{ path, line: startLine }]) !== null;
	return (
		<div className="flex min-h-0 shrink-[0.5] flex-col border-t empty:hidden">
			<MembersElsewhere members={elsewhere} />
			<div className="min-h-0 overflow-auto [scrollbar-width:thin] empty:hidden">
				{sections
					.filter((section) => !isThere(section))
					.map((section) => {
						const file = diff.find((each) => filePath(each) === section.path);
						return file ? (
							<SectionCode
								key={section.id}
								step={step}
								section={section}
								file={file}
							/>
						) : null;
					})}
			</div>
		</div>
	);
}

function SectionCode({
	step,
	section,
	file,
}: {
	step: StepView;
	section: MemberSection;
	file: ParsedFileDiff;
}) {
	const { text } = useFileSource(file);
	const part = useMemo(
		() =>
			text === null
				? undefined
				: withMoreLines({ file, parts: [] }, text, [], [section]).parts[0],
		[file, text, section],
	);
	if (!part) return null;
	return (
		<>
			<CodeLines
				file={file}
				part={part}
				ends={[]}
				withNumbers
				header={<MemberTitle section={section} stepId={step.id} />}
			/>
			{section.linesLeft > 0 ? (
				<p className="px-4 py-1 text-xs text-muted-foreground">
					⋯ {section.linesLeft} more lines
				</p>
			) : null}
		</>
	);
}

/** Puts the view in its place, before the user sees it and when its size changes. */
function useSpot(
	view: RefObject<HTMLElement | null>,
	pane: RefObject<HTMLElement | null>,
	{ source, anchor }: OpenPreview,
): void {
	const { kind } = source;
	useLayoutEffect(() => {
		const element = view.current;
		if (!element || !pane.current) return;
		const box = pane.current.getBoundingClientRect();
		const row = anchor.closest("tr");
		const spot =
			kind === "card" || !row
				? spotForCard(
						box,
						anchor.getBoundingClientRect(),
						strongLines(pane.current),
					)
				: spotForLine(
						box,
						row.getBoundingClientRect(),
						anchor.getBoundingClientRect(),
						kind === "option"
							? (document
									.querySelector("[data-link-list]")
									?.getBoundingClientRect() ?? null)
							: null,
					);
		const room = roomIn(spot);
		const place = () => {
			element.style.maxWidth = `${room.width}px`;
			element.style.maxHeight = `${room.height}px`;
			const { left, top } = placeIn(spot, {
				width: element.offsetWidth,
				height: element.offsetHeight,
			});
			element.style.left = `${left}px`;
			element.style.top = `${top}px`;
		};
		place();
		const size = new ResizeObserver(place);
		size.observe(element);
		return () => size.disconnect();
	}, [view, pane, anchor, kind]);
}

/** The strong lines that the user can see in the pane, from top to bottom. */
function strongLines(pane: HTMLElement): Box[] {
	const view = pane.getBoundingClientRect();
	const rows = pane.querySelectorAll(
		".link-line:has(.link-label[data-link-active])",
	);
	return [...rows].flatMap((row) => {
		const { top, bottom, left, right } = row.getBoundingClientRect();
		// The header of a file stays at the top, over its lines.
		const header = row
			.closest("[data-diff-scroll]")
			?.querySelector("header")
			?.getBoundingClientRect();
		const shown = {
			left,
			right,
			top: Math.max(top, view.top, header?.bottom ?? 0),
			bottom: Math.min(bottom, view.bottom),
		};
		return shown.bottom > shown.top ? [shown] : [];
	});
}
