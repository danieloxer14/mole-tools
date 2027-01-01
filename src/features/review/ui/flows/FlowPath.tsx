import { cn } from "cn";
import { ArrowLeftRight, CornerUpLeft } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFlowsContext } from "./context";
import { dragToScroll, goToNode } from "./FlowGraph";
import { layoutGraph } from "./graph-layout";
import { flowLetter, flowPaths, flowsOf, type PathStep } from "./groups";
import type { FlowView, StepView } from "./model";
import { fileName } from "./parts";
import type { TabPlace } from "./place";
import { RowStep, useCurrentInSight } from "./RowStep";
import { type StepNote, stepContexts, stepNotes } from "./step-contexts";

/** The same picture in two sizes. The height of a large card comes from its text. */
const SMALL = {
	width: 114,
	height: 44,
	overhang: 0,
	margin: 3,
	nodesep: 5,
	edgesep: 5,
	ranksep: 12,
	isPacked: true,
};
const LARGE = {
	...SMALL,
	width: 250,
	height: 120,
	margin: 12,
	nodesep: 14,
	edgesep: 10,
	ranksep: 36,
};
/** The small picture is as wide as the page, between these parts of its own width. */
const STRETCH = { min: 0.8, max: 2 };
const percent = (part: number, whole: number) => `${(100 * part) / whole}%`;

interface PathProps {
	tab: FlowView;
	/** The open one: the tab itself, or the flow of a group that the user follows. */
	flow: FlowView;
	at: Extract<TabPlace, { tab: "flow" }>;
}

/** Every flow of a group with its letter. A press follows one of them. */
export function FlowPicker({
	group,
	members,
	flow,
	isWide,
}: {
	group: FlowView;
	members: readonly FlowView[];
	flow: FlowView;
	/** The flows are side by side, and not below each other. */
	isWide: boolean;
}) {
	const follow = useFollow();
	return (
		<fieldset
			aria-label="Follow one flow"
			className={cn(
				"flex min-w-0 text-[11px] leading-[15px]",
				isWide ? "flex-wrap gap-x-3 py-1.5" : "flex-col",
			)}
		>
			{members.map((each) => (
				<button
					key={each.id}
					type="button"
					aria-pressed={each === flow}
					title={each.name}
					className={cn(
						"min-w-0 truncate rounded px-1 text-left text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
						each === flow && "bg-accent text-foreground underline",
					)}
					onClick={() => follow(each === flow ? group : each)}
				>
					<span className="font-semibold">{flowLetter(members, each)}</span>{" "}
					{each.name}
				</button>
			))}
		</fieldset>
	);
}

/** Goes to the open step in another flow of the group, or else to its start. */
export function useFollow() {
	const { place, move } = useFlowsContext();
	return (next: FlowView) => {
		const stop = next.stops.findIndex(
			({ stepId }) => stepId === place.now.stepId,
		);
		move({
			type: "goToStop",
			at: { tab: "flow", flowId: next.id, stop: Math.max(0, stop) },
		});
	};
}

/** The path in the place of the code, with every description. */
export function LargeFlowPath(props: PathProps) {
	const view = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		// The focus was in the code, which is hidden now.
		const { activeElement } = document;
		if (activeElement === document.body || activeElement?.closest("[inert]"))
			view.current?.focus({ preventScroll: true });
	}, []);
	return (
		<section
			ref={view}
			aria-label={`Path of ${props.tab.name}`}
			tabIndex={-1}
			className="absolute inset-0 flex bg-background outline-none"
		>
			<FlowPath {...props} />
		</section>
	);
}

/**
 * The steps of a tab from left to right. Steps that flows take side by side are in one
 * column, and the lines part and meet. Each step is there one time.
 */
export function FlowPath({
	tab,
	flow,
	at,
	isSmall = false,
}: PathProps & { isSmall?: boolean }) {
	const { model, move, graphView } = useFlowsContext();
	const members = flowsOf(tab);
	const followed = flow === tab ? null : flow;
	const { steps, links } = useMemo(() => flowPaths(tab), [tab]);
	const notes = useMemo(
		() =>
			new Map(
				steps.map(({ id }) => [id, stepNotes(stepContexts(flowsOf(tab), id))]),
			),
		[steps, tab],
	);
	const list = useRef<HTMLOListElement>(null);
	const [heights, setHeights] = useState<ReadonlyMap<string, number>>(
		new Map(),
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Only other cards have other heights.
	useLayoutEffect(() => {
		if (isSmall) return;
		const cards =
			list.current?.querySelectorAll<HTMLElement>("[data-graph-node]") ?? [];
		setHeights(
			new Map(
				[...cards].map((card) => [
					card.dataset.graphNode ?? "",
					card.offsetHeight,
				]),
			),
		);
	}, [isSmall, steps]);
	const sizes = isSmall ? SMALL : LARGE;
	const drawn = useMemo(
		() =>
			layoutGraph(
				{
					nodes: steps.map(({ id }) => ({
						id,
						height: heights.get(id) || sizes.height,
					})),
					links: links.map((link) => ({
						...link,
						out: "",
						in: "",
						isBothWays: false,
						weight: link.flows.length,
					})),
				},
				sizes,
			),
		[steps, links, heights, sizes],
	);
	const currentId = flow.stops[at.stop]?.stepId ?? "";
	const current = useCurrentInSight(`${currentId} ${drawn.height}`);

	const open = (stepId: string) => {
		const visits = stopsAt(flow, stepId);
		// A second press in the small picture goes to the next visit of the flow.
		const stop =
			visits.find((index) => isSmall && index > at.stop) ?? visits[0];
		graphView.setWanted(false);
		if (stop === undefined) move({ type: "open", stepId });
		else move({ type: "goToStop", at: { ...at, stop } });
	};
	const card = (path: PathStep, step: StepView) => {
		// The stops of a group are only the order of its steps.
		const visits = flow.members ? [] : stopsAt(flow, path.id);
		const visit = visits.find((index) => index === at.stop) ?? visits[0];
		const own = notes.get(path.id) ?? [];
		return (
			<RowStep
				step={step}
				buttonRef={path.id === currentId ? current : null}
				className={cn(
					"flex-col items-stretch justify-between gap-0 pr-1 pl-2",
					isSmall
						? "py-0.5 text-[11px] leading-[13px]"
						: "bg-card py-1.5 text-xs",
				)}
				isWhole={!isSmall}
				hint={isSmall ? <PathHint step={path} members={members} /> : undefined}
				details={
					isSmall ? undefined : (
						<LargeDetails
							step={step}
							notes={own}
							members={members}
							followed={followed}
						/>
					)
				}
				footer={
					<PathFooter
						step={path}
						members={members}
						followed={followed}
						noteCount={own.length}
						stops={visits.map((index) => index + 1)}
					/>
				}
				onOpen={() => open(path.id)}
			>
				{(isSmall && visit !== undefined && flow.stops[visit]?.note) ||
					step.step.title}
			</RowStep>
		);
	};
	return (
		<div
			data-step-row
			className={cn(
				"overflow-auto [scrollbar-width:thin]",
				isSmall
					? "max-h-44 py-1 text-xs"
					: "flex min-w-0 flex-1 cursor-grab overscroll-contain active:cursor-grabbing",
			)}
			{...(isSmall
				? {}
				: {
						...dragToScroll,
						onKeyDown: (event) => goToNode(event, drawn.places, currentId),
					})}
		>
			<div
				className={cn("relative", !isSmall && "m-auto shrink-0")}
				style={{
					height: drawn.height,
					minWidth: drawn.width * (isSmall ? STRETCH.min : 1),
					maxWidth: drawn.width * (isSmall ? STRETCH.max : 1),
				}}
			>
				<svg
					aria-hidden="true"
					viewBox={`0 0 ${drawn.width} ${drawn.height}`}
					preserveAspectRatio="none"
					className="absolute inset-0 size-full"
				>
					{drawn.links.map(({ from, to, path, flows }) => {
						const isOn = followed !== null && flows.includes(followed);
						return (
							<path
								key={`${from} ${to}`}
								d={path}
								fill="none"
								stroke="currentColor"
								strokeWidth={isOn ? 2.5 : 1.25}
								vectorEffect="non-scaling-stroke"
								className={cn(
									"text-muted-foreground",
									isOn && "text-foreground",
									followed && !isOn && "opacity-25",
								)}
							/>
						);
					})}
				</svg>
				<ol ref={list} aria-label={`Steps of ${tab.name}`}>
					{steps.map((path) => {
						const step = model.byId.get(path.id);
						const corner = drawn.places.get(path.id);
						return step && corner ? (
							<li
								key={path.id}
								data-path-step={path.id}
								data-graph-node={path.id}
								className={cn(
									"absolute flex bg-background",
									followed && !path.flows.includes(followed) && "opacity-45",
								)}
								style={{
									left: percent(corner.x, drawn.width),
									width: percent(sizes.width, drawn.width),
									top: corner.y,
									height: isSmall ? sizes.height : undefined,
								}}
							>
								{card(path, step)}
							</li>
						) : null;
					})}
				</ol>
			</div>
		</div>
	);
}

const stopsAt = (flow: FlowView, stepId: string): number[] =>
	flow.stops.flatMap((stop, index) => (stop.stepId === stepId ? [index] : []));

/**
 * Each flow has its own place, which is the same on every card. So the user can go along
 * one letter from left to right.
 */
function PathFooter({
	step: { flows, returning, goingBack },
	members,
	followed,
	noteCount,
	stops,
}: {
	step: PathStep;
	members: readonly FlowView[];
	followed: FlowView | null;
	noteCount: number;
	/** Of the one flow that the picture shows or that the user follows. */
	stops: readonly number[];
}) {
	return (
		<span className="flex min-w-0 flex-1 items-center gap-0.5 text-[10px] leading-[12px]">
			<span className="flex min-w-0 flex-1">
				{members.length > 1
					? members.map((flow) => {
							const isHere = flows.includes(flow);
							return (
								<span
									key={flow.id}
									className={cn(
										"w-[7px] text-center",
										isHere ? "text-foreground" : "opacity-40",
										isHere && flow === followed && "font-bold underline",
									)}
								>
									{isHere ? flowLetter(members, flow) : "·"}
								</span>
							);
						})
					: null}
			</span>
			{returning.length > 0 ? (
				<CornerUpLeft
					role="img"
					aria-label="Flows come back here"
					className="size-2.5 shrink-0"
				/>
			) : null}
			{goingBack.length > 0 ? (
				<ArrowLeftRight
					role="img"
					aria-label="A flow has another order"
					className="size-2.5 shrink-0"
				/>
			) : null}
			{stops.length > 0 ? (
				<span
					role="img"
					aria-label={`Stop ${stops.join(" and ")}`}
					className="shrink-0 rounded-full bg-foreground px-1 font-medium text-background tabular-nums"
				>
					{stops.join("·")}
				</span>
			) : noteCount > 1 ? (
				<span
					role="img"
					aria-label={`${noteCount} descriptions`}
					className="shrink-0 rounded border px-0.5 tabular-nums"
				>
					{noteCount}
				</span>
			) : null}
		</span>
	);
}

function PathHint({
	step: { flows, returning, goingBack },
	members,
}: {
	step: PathStep;
	members: readonly FlowView[];
}) {
	const names = (list: readonly FlowView[]) =>
		list.map(({ name }) => name).join(", ");
	return (
		<>
			<p>{flows.length === members.length ? "All flows" : names(flows)}</p>
			{returning.length > 0 ? <p>Come back here: {names(returning)}</p> : null}
			{goingBack.length > 0 ? (
				<p>Go from here to an earlier step: {names(goingBack)}</p>
			) : null}
		</>
	);
}

function LargeDetails({
	step,
	notes,
	members,
	followed,
}: {
	step: StepView;
	notes: readonly StepNote[];
	members: readonly FlowView[];
	followed: FlowView | null;
}) {
	return (
		<span className="block py-1 text-[11px] leading-[14px] font-normal">
			<span className="mb-1 block truncate font-mono text-[10px] text-muted-foreground">
				{fileName(step.paths[0] ?? "")}
			</span>
			{notes.map(({ note, flows }) => (
				<span
					key={note}
					className={cn(
						"flex gap-1.5",
						followed && !flows.includes(followed) && "opacity-45",
					)}
				>
					{members.length > 1 ? (
						<span className="w-5 shrink-0 font-semibold break-all text-muted-foreground">
							{flows.map((flow) => flowLetter(members, flow)).join("")}
						</span>
					) : null}
					<span>{note}</span>
				</span>
			))}
		</span>
	);
}
