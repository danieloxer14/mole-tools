import { cn } from "cn";
import { FlaskConical } from "lucide-react";
import {
	type KeyboardEvent,
	type PointerEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Button } from "../components/ui/button";
import { useFlowsContext } from "./context";
import {
	buildFlowGraph,
	type FoldSide,
	foldKey,
	foldsIn,
	type FlowGraph as Graph,
	type GraphLink,
	type GraphNode,
	startFolds,
} from "./flow-graph";
import {
	LABEL_HEIGHT,
	layoutGraph,
	NODE_HEIGHT,
	NODE_WIDTH,
	type PlacedLink,
} from "./graph-layout";
import type { FlowView, StepView } from "./model";
import {
	fileName,
	ImportanceEdge,
	StepName,
	stepBorder,
	ViewedMark,
	WithHint,
} from "./parts";

const SIDES = ["callers", "needs"] as const;
const foldWords = (side: FoldSide, count: number) =>
	`${plural(count, "step")} that ${side === "needs" ? "this code needs" : count === 1 ? "uses this code" : "use this code"}`;
/** The space between a node and the edge of the view after a scroll. */
const SCROLL_MARGIN = 20;

const pathName = ({ paths }: StepView) => fileName(paths[0] ?? "");
const plural = (count: number, word: string) =>
	`${count} ${word}${count === 1 ? "" : "s"}`;

/** The steps of a flow and their links, in the place of the open step. */
export function FlowGraph({ flow }: { flow: FlowView }) {
	const {
		model,
		place,
		graphView: { folds: savedFolds, setFolds },
	} = useFlowsContext();
	const { stepId } = place.now;
	const firstFolds = useMemo(() => startFolds(model, flow), [model, flow]);
	const openFolds = savedFolds[flow.id] ?? firstFolds;
	const graph = useMemo(
		() => buildFlowGraph(model, flow, openFolds),
		[model, flow, openFolds],
	);
	const drawn = useMemo(() => layoutGraph(graph), [graph]);
	/** The node that the pointer or the keyboard is on. */
	const [active, setActive] = useState<string | null>(null);
	/** One node takes part in the Tab order. The arrow keys go to the others. */
	const [tabStop, setTabStop] = useState<string | null>(null);
	const view = useRef<HTMLDivElement>(null);
	const keepInPlace = useRef<{
		id: string;
		x: number;
		y: number;
		isForOpenStep: boolean;
	} | null>(null);

	const showOpenStep = () => {
		const element = view.current;
		const node = drawn.places.get(stepId);
		if (!element || !node) return;
		element.scrollBy({
			left: outOfSight(
				node.x - element.scrollLeft,
				NODE_WIDTH,
				element.clientWidth,
			),
			top: outOfSight(
				node.y - element.scrollTop,
				NODE_HEIGHT,
				element.clientHeight,
			),
		});
	};
	// The folds change the places of the nodes. The pressed one stays under the pointer.
	// biome-ignore lint/correctness/useExhaustiveDependencies: Only a new picture moves the nodes.
	useLayoutEffect(() => {
		const kept = keepInPlace.current;
		const now = kept && drawn.places.get(kept.id);
		keepInPlace.current = null;
		if (!kept || !now) return;
		view.current?.scrollBy({
			left: now.x - kept.x,
			top: now.y - kept.y,
			behavior: "instant",
		});
		// The user can have opened the fold to see this step.
		if (!kept.isForOpenStep) return;
		showOpenStep();
		focusNode(view.current, stepId);
	}, [drawn]);
	useLayoutEffect(() => {
		// The focus was in the code, which is hidden now.
		const { activeElement } = document;
		if (activeElement === document.body || activeElement?.closest("[inert]"))
			view.current?.focus({ preventScroll: true });
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Only a move brings the open step into sight.
	useLayoutEffect(showOpenStep, [place.visit]);

	const allFolds = foldsIn(graph);
	const changeFolds = (
		folds: ReadonlySet<string>,
		keptId: string,
		isForOpenStep = false,
	) => {
		const at = drawn.places.get(keptId);
		if (at) keepInPlace.current = { id: keptId, ...at, isForOpenStep };
		setFolds(flow.id, folds);
	};
	const toggleFold = (id: string, side: FoldSide, isForOpenStep = false) => {
		const key = foldKey(id, side);
		const next = new Set(openFolds);
		if (!next.delete(key)) next.add(key);
		changeFolds(next, id, isForOpenStep);
	};
	const near = new Set(
		graph.links.flatMap(({ from, to }) =>
			from === active || to === active ? [from, to] : [],
		),
	);
	const inTabOrder = [tabStop, stepId, graph.nodes[0]?.id].find((id) =>
		drawn.places.has(id ?? ""),
	);
	return (
		<section
			aria-label={`Graph of ${flow.name}`}
			className="absolute inset-0 flex flex-col bg-background"
		>
			<GraphBar
				graph={graph}
				openId={stepId}
				active={active}
				areAllOpen={allFolds.every((key) => openFolds.has(key))}
				onShowAll={
					allFolds.length > 0
						? (all) => changeFolds(new Set(all ? allFolds : []), stepId)
						: undefined
				}
				onShowFold={(id, side) => toggleFold(id, side, true)}
			/>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: A drag scrolls, and the keyboard has the arrow keys. */}
			<div
				ref={view}
				data-graph-view
				tabIndex={-1}
				className="mr-(--agent-panel-cover,0px) flex min-h-0 flex-1 cursor-grab overflow-auto outline-none overscroll-contain [scrollbar-width:thin] active:cursor-grabbing motion-safe:scroll-smooth"
				onKeyDown={(event) => goToNode(event, drawn.places, inTabOrder)}
				{...dragToScroll}
			>
				<div
					className="relative m-auto shrink-0"
					style={{ width: drawn.width, height: drawn.height }}
				>
					<Links
						width={drawn.width}
						height={drawn.height}
						links={drawn.links}
						active={active}
					/>
					<ul>
						{graph.nodes.map((node) => {
							const step = model.byId.get(node.id);
							const at = drawn.places.get(node.id);
							return step && at ? (
								<Node
									key={node.id}
									at={at}
									node={node}
									step={step}
									links={graph.links}
									isFaded={
										active !== null && active !== node.id && !near.has(node.id)
									}
									isTabStop={node.id === inTabOrder}
									openFolds={openFolds}
									onEnter={() => setActive(node.id)}
									onLeave={() => setActive(null)}
									onFocus={() => {
										setTabStop(node.id);
										setActive(node.id);
									}}
									onToggleFold={(side) => toggleFold(node.id, side)}
								/>
							) : null;
						})}
					</ul>
				</div>
			</div>
		</section>
	);
}

/** How far to scroll, so that the part from `start` is in the view. */
function outOfSight(start: number, size: number, view: number): number {
	const before = start - SCROLL_MARGIN;
	const after = start + size + SCROLL_MARGIN - view;
	return before < 0 ? before : Math.max(after, 0);
}

/** A drag on the background scrolls the graph. */
const dragToScroll = {
	onPointerDown(event: PointerEvent<HTMLDivElement>) {
		const { target, currentTarget, button, pointerType, pointerId } = event;
		if (button !== 0 || pointerType !== "mouse") return;
		if (target instanceof Element && target.closest("button")) return;
		currentTarget.setPointerCapture(pointerId);
	},
	onPointerMove({
		currentTarget,
		pointerId,
		movementX,
		movementY,
	}: PointerEvent<HTMLDivElement>) {
		if (currentTarget.hasPointerCapture(pointerId))
			currentTarget.scrollBy({
				left: -movementX,
				top: -movementY,
				behavior: "instant",
			});
	},
};

function focusNode(view: HTMLElement | null, id: string): void {
	view
		?.querySelector<HTMLElement>(`[data-graph-node="${id}"] [data-open-step]`)
		?.focus();
}

const DIRECTIONS: Record<string, { x: number; y: number }> = {
	ArrowLeft: { x: -1, y: 0 },
	ArrowRight: { x: 1, y: 0 },
	ArrowUp: { x: 0, y: -1 },
	ArrowDown: { x: 0, y: 1 },
};

/** The arrow keys go to the nearest node in their direction. */
function goToNode(
	event: KeyboardEvent<HTMLElement>,
	places: ReadonlyMap<string, { x: number; y: number }>,
	/** Where the keys start. */
	first: string | null | undefined,
): void {
	const direction = DIRECTIONS[event.key];
	const from =
		event.target instanceof Element
			? event.target.closest("[data-graph-node]")
			: null;
	const here = places.get(from?.getAttribute("data-graph-node") ?? "");
	if (!direction) return;
	event.preventDefault();
	if (!here) {
		focusNode(event.currentTarget, first ?? "");
		return;
	}
	const [next] = [...places]
		.map(([id, { x, y }]) => {
			const along = (x - here.x) * direction.x + (y - here.y) * direction.y;
			const aside = (x - here.x) * direction.y + (y - here.y) * direction.x;
			return { id, along, distance: along + 2 * Math.abs(aside) };
		})
		.filter(({ along }) => along > 0)
		.sort((a, b) => a.distance - b.distance);
	if (next) focusNode(event.currentTarget, next.id);
}

/**
 * What the graph shows, and what it does not show. With a node active, its full title and
 * file. A tooltip would cover the links of the node.
 */
function GraphBar({
	graph: { nodes },
	openId,
	active,
	areAllOpen,
	onShowAll,
	onShowFold,
}: {
	graph: Graph;
	/** The open step. */
	openId: string;
	active: string | null;
	areAllOpen: boolean;
	/** Not set when nothing is folded. */
	onShowAll?: (all: boolean) => void;
	onShowFold(id: string, side: FoldSide): void;
}) {
	const { model } = useFlowsContext();
	const step = model.byId.get(openId);
	const activeStep = model.byId.get(active ?? "");
	const inFlow = nodes.filter(({ stops }) => stops.length > 0).length;
	const shown = new Set(nodes.map(({ id }) => id));
	const folded = new Set(
		nodes.flatMap(({ folds }) =>
			SIDES.flatMap((side) => folds[side]).filter((id) => !shown.has(id)),
		),
	).size;
	const fold = nodes.flatMap(({ id, folds }) =>
		SIDES.filter((side) => folds[side].includes(openId)).map((side) => ({
			id,
			side,
		})),
	)[0];
	return (
		<div className="mr-(--agent-panel-cover,0px) flex h-6 shrink-0 items-center gap-3 overflow-hidden px-3 text-xs whitespace-nowrap text-muted-foreground">
			<span>
				{plural(inFlow, "step")} of this flow
				{nodes.length > inFlow ? `, ${nodes.length - inFlow} linked` : ""}
				{folded > 0 ? `, ${folded} folded` : ""}
			</span>
			{onShowAll ? (
				<Button
					type="button"
					variant="link"
					size="xs"
					className="h-auto px-0"
					onClick={() => onShowAll(!areAllOpen)}
				>
					{areAllOpen ? "Fold the linked steps" : "Show all"}
				</Button>
			) : null}
			{step && !shown.has(step.id) ? (
				<span role="status" className="min-w-0 truncate">
					The open step {step.label} is{" "}
					{fold ? (
						<>
							folded at {model.byId.get(fold.id)?.label}.{" "}
							<Button
								type="button"
								variant="link"
								size="xs"
								className="h-auto px-0"
								onClick={() => onShowFold(fold.id, fold.side)}
							>
								Show it
							</Button>
						</>
					) : (
						"not in this graph."
					)}
				</span>
			) : null}
			{activeStep ? (
				<span aria-hidden className="min-w-0 truncate">
					<span className="text-foreground">
						<StepName step={activeStep} />
					</span>{" "}
					<span className="font-mono">{activeStep.paths[0]}</span>
				</span>
			) : null}
		</div>
	);
}

/** The words of a link, read from the active node, or else from the arrow's start. */
const wordsOf = (link: GraphLink, active: string | null) =>
	link.to === active ? link.in : link.out;

function Links({
	width,
	height,
	links,
	active,
}: {
	width: number;
	height: number;
	links: readonly PlacedLink[];
	active: string | null;
}) {
	const drawn = links.map((link) => {
		const isActive = link.from === active || link.to === active;
		return {
			link,
			key: `${link.from} ${link.to}`,
			className: cn(
				"text-muted-foreground transition-opacity",
				isActive && "text-link-mark",
				active !== null && !isActive && "opacity-20",
			),
		};
	});
	return (
		<svg
			aria-hidden="true"
			width={width}
			height={height}
			className="absolute inset-0"
		>
			{drawn.map(({ link, key, className }) => (
				<g key={key} data-link={key} className={className}>
					<path
						d={link.path}
						fill="none"
						stroke="currentColor"
						strokeWidth={1.25}
					/>
					<path d={link.arrows} fill="currentColor" />
				</g>
			))}
			{/* After all lines, so that no line is over a word. */}
			{drawn.map(({ link, key, className }) => (
				<text
					key={key}
					data-link-words={key}
					x={link.label.x}
					y={link.label.y}
					dy="0.35em"
					textAnchor="middle"
					fontSize={LABEL_HEIGHT - 3}
					fill="currentColor"
					stroke="var(--background)"
					strokeWidth={5}
					paintOrder="stroke"
					className={cn(
						className,
						active === null && "text-foreground/80",
						"select-none",
					)}
				>
					{wordsOf(link, active)}
				</text>
			))}
		</svg>
	);
}

function Node({
	node: { id, stops, folds },
	at,
	step,
	links,
	isFaded,
	isTabStop,
	openFolds,
	onEnter,
	onLeave,
	onFocus,
	onToggleFold,
}: {
	node: GraphNode;
	at: { x: number; y: number };
	step: StepView;
	links: readonly GraphLink[];
	isFaded: boolean;
	isTabStop: boolean;
	openFolds: ReadonlySet<string>;
	onEnter(): void;
	onLeave(): void;
	onFocus(): void;
	onToggleFold(side: FoldSide): void;
}) {
	const { model, status, place, move, graphView } = useFlowsContext();
	const { importance, viewed = false } = status.get(id) ?? {};
	const isOpen = place.now.stepId === id;
	const isLast = place.trail.at(-1)?.stepId === id;
	const spoken = [
		stops.length > 0
			? `Stop ${stops.join(" and ")}`
			: "Linked, not in the flow",
		pathName(step),
		...links.flatMap((link) => {
			const other =
				link.from === id ? link.to : link.to === id ? link.from : null;
			return other === null
				? []
				: [`${wordsOf(link, id)} ${model.byId.get(other)?.label}`];
		}),
		viewed ? "Viewed" : "",
		step.tests.length > 0 ? plural(step.tests.length, "test") : "",
		importance
			? `Importance ${importance.score} of 5: ${importance.reason}`
			: "",
		isLast ? "Came from" : "",
	].filter(Boolean);
	return (
		<li
			data-graph-node={id}
			style={{ left: at.x, top: at.y, width: NODE_WIDTH, height: NODE_HEIGHT }}
			className={cn(
				"absolute rounded-md transition-opacity",
				isFaded && "opacity-35",
			)}
			onPointerEnter={onEnter}
			onPointerLeave={onLeave}
			onFocus={onFocus}
			onBlur={onLeave}
		>
			<button
				type="button"
				data-open-step
				data-came-from={isLast || undefined}
				tabIndex={isTabStop ? 0 : -1}
				aria-current={isOpen ? "step" : undefined}
				aria-description={spoken.join(". ")}
				className={cn(
					"relative flex size-full cursor-pointer flex-col justify-between overflow-hidden rounded-md border bg-card py-1 pr-1.5 pl-2.5 text-left text-[11px] leading-[13px] outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/40",
					stops.length === 0 &&
						"bg-background text-muted-foreground [border-style:dashed]",
					isOpen && "border-primary bg-accent ring-2 ring-primary",
					stepBorder(isLast && !isOpen, viewed),
				)}
				onClick={() => {
					graphView.setWanted(false);
					move({ type: "open", stepId: id });
				}}
			>
				{importance ? <ImportanceEdge score={importance.score} /> : null}
				<span
					className={cn(
						"line-clamp-3",
						stops.length > 0 && "font-medium",
						// The stop numbers are on this corner.
						stops.length > 0 && "pr-1",
					)}
				>
					<StepName step={step} />
				</span>
				<span className="flex items-center gap-1 text-[10px] leading-3 text-muted-foreground">
					<span className="min-w-0 flex-1 truncate font-mono">
						{pathName(step)}
					</span>
					{step.tests.length > 0 ? (
						<span className="flex items-center gap-0.5">
							<FlaskConical aria-hidden className="size-2.5" />
							{step.tests.length}
						</span>
					) : null}
					{viewed ? <ViewedMark /> : null}
				</span>
			</button>
			{stops.length > 0 ? (
				<span
					aria-hidden
					className="pointer-events-none absolute -top-2 right-1.5 rounded-full bg-foreground px-1.5 text-[10px] leading-3.5 font-medium text-background tabular-nums"
				>
					{stops.join(" · ")}
				</span>
			) : null}
			{SIDES.map((side) =>
				folds[side].length > 0 ? (
					<Fold
						key={side}
						side={side}
						stepIds={folds[side]}
						isOpen={openFolds.has(foldKey(id, side))}
						isTabStop={isTabStop}
						onToggle={() => onToggleFold(side)}
					/>
				) : null,
			)}
		</li>
	);
}

/** The linked steps of one side that are not in the graph yet. */
function Fold({
	side,
	stepIds,
	isOpen,
	isTabStop,
	onToggle,
}: {
	side: FoldSide;
	stepIds: readonly string[];
	isOpen: boolean;
	isTabStop: boolean;
	onToggle(): void;
}) {
	const { model, place } = useFlowsContext();
	const words = `${isOpen ? "Fold" : "Show"} ${foldWords(side, stepIds.length)}`;
	return (
		<WithHint
			hint={
				<>
					{words}: {stepIds.map((id) => model.byId.get(id)?.label).join(", ")}
				</>
			}
		>
			<button
				type="button"
				data-fold={side}
				tabIndex={isTabStop ? 0 : -1}
				aria-expanded={isOpen}
				aria-label={words}
				className={cn(
					"absolute -bottom-2 h-4 min-w-5 rounded-full border bg-popover px-1 text-[10px] leading-3 font-medium text-popover-foreground tabular-nums outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
					side === "callers" ? "-left-2" : "-right-2",
					!isOpen &&
						stepIds.includes(place.now.stepId) &&
						"border-primary ring-1 ring-primary",
				)}
				onClick={onToggle}
			>
				{isOpen ? "−" : "+"}
				{stepIds.length}
			</button>
		</WithHint>
	);
}
