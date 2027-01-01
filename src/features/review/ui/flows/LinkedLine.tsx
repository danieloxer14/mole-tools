import { ArrowRight, ChevronDown } from "lucide-react";
import { type MouseEvent, type ReactNode, useCallback, useRef } from "react";
import type { LineMark } from "../diff/types";
import { useFlowsContext } from "./context";
import type { LineLinks, LinkedName, LinkTarget } from "./link-lines";
import {
	isStrong,
	type PointingStore,
	type Source,
	usePointing,
	usePointingStore,
} from "./pointing";

/** The pointer moves a little during a press. More than this selects text. */
const DRAG_PX = 4;

const hasSelection = () => window.getSelection()?.isCollapsed === false;

/** What the diff needs to mark a line of a link. */
export function toLineMark(links: LineLinks, store: PointingStore): LineMark {
	const { id, targets } = links;
	const names = new Map(
		links.names.map((name) => [
			name.start,
			{
				name,
				source: { kind: "name", line: id, targets: name.targets } as const,
			},
		]),
	);
	const label: Source = { kind: "label", line: id, targets };
	const line: Source = { kind: "line", line: id, targets };
	const enter = (target: EventTarget, row: Element, canOpen: boolean) => {
		const part =
			target instanceof Element
				? target.closest("[data-link-name], .link-label")
				: null;
		const start = part?.getAttribute("data-link-name");
		const source = !part
			? line
			: start == null
				? label
				: (names.get(Number(start))?.source ?? line);
		store.send({ type: "enter", source, anchor: part ?? row, canOpen });
	};
	return {
		names: links.names,
		renderName: ({ start }, code) => {
			const known = names.get(start);
			return known ? (
				<LinkName line={id} name={known.name}>
					{code}
				</LinkName>
			) : (
				code
			);
		},
		label: <LinkLabel links={links} />,
		rowProps: {
			id: undefined,
			...{ "data-link-line": id },
			onPointerOver: ({ target, currentTarget }) =>
				enter(target, currentTarget, false),
			// Not with `onPointerOver`: a line can also come under a pointer that is still.
			// A pressed button, or selected text, is a drag over the code.
			onPointerMove: ({ target, currentTarget, buttons, pointerType }) =>
				enter(
					target,
					currentTarget,
					buttons === 0 && pointerType !== "touch" && !hasSelection(),
				),
			onPointerLeave: () => store.send({ type: "leave" }),
			onPointerDown: () => store.send({ type: "press" }),
			onFocus: ({ target, currentTarget }) =>
				enter(target, currentTarget, target.matches(":focus-visible")),
			onBlur: ({ currentTarget, relatedTarget }) => {
				if (!currentTarget.contains(relatedTarget))
					store.send({ type: "leave" });
			},
		},
	};
}

/** A press on a line or a name. With more than one step, it opens the list. */
function useOpenLinks(line: string, targets: readonly LinkTarget[]) {
	const { move } = useFlowsContext();
	const store = usePointingStore();
	return useCallback(
		(anchor: Element) => {
			const [first, ...others] = targets;
			if (!first) return;
			if (others.length > 0)
				store.send({ type: "openList", list: { line, targets, anchor } });
			else
				move({
					type: "open",
					stepId: first.stepId,
					line: first.other ?? undefined,
				});
		},
		[line, targets, move, store],
	);
}

/** An underlined name. It is not a `button`, because its text must be selectable. */
function LinkName({
	line,
	name: { start, label, targets },
	children,
}: {
	line: string;
	name: LinkedName;
	children: ReactNode;
}) {
	const isActive = usePointing((state) => isStrong(state, line, targets));
	const open = useOpenLinks(line, targets);
	const pressedAt = useRef({ x: 0, y: 0 });
	const isDrag = ({ clientX, clientY }: MouseEvent) =>
		Math.hypot(clientX - pressedAt.current.x, clientY - pressedAt.current.y) >
		DRAG_PX;
	return (
		// biome-ignore lint/a11y/useSemanticElements: The text of a button cannot be selected.
		<span
			role="button"
			tabIndex={0}
			data-link-name={start}
			data-link-active={isActive || undefined}
			aria-haspopup={targets.length > 1 ? "menu" : undefined}
			aria-description={label}
			className="link-name"
			onMouseDown={({ clientX, clientY }) => {
				pressedAt.current = { x: clientX, y: clientY };
			}}
			onClick={(event) => {
				// The keyboard and a screen reader give no place and no count.
				if (event.detail > 0 && isDrag(event)) return;
				open(event.currentTarget);
			}}
			onKeyDown={(event) => {
				if (event.key !== "Enter" && event.key !== " ") return;
				event.preventDefault();
				event.stopPropagation();
				open(event.currentTarget);
			}}
		>
			{children}
		</span>
	);
}

/** Says what the line is linked with, and opens it. */
function LinkLabel({ links: { id, targets, label } }: { links: LineLinks }) {
	const isActive = usePointing((state) => isStrong(state, id, targets));
	const open = useOpenLinks(id, targets);
	const isList = targets.length > 1;
	return (
		<button
			type="button"
			className="link-label"
			data-link-active={isActive || undefined}
			aria-haspopup={isList ? "menu" : undefined}
			onClick={({ currentTarget }) => open(currentTarget)}
		>
			<span className="truncate">{label}</span>
			{isList ? <ChevronDown aria-hidden /> : <ArrowRight aria-hidden />}
		</button>
	);
}
