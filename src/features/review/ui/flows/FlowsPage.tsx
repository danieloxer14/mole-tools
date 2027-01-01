import { cn } from "cn";
import {
	type RefObject,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
} from "react";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import type { FlowsContent } from "../../flows/schema";
import { stepFiles } from "../../flows/step-lines";
import type { ImportanceFile, ImportanceStatus } from "../../importance";
import { useFlowsScreen } from "../analytics/use-observer";
import { Button } from "../components/ui/button";
import { publishToPage } from "../diff/DiffHeader";
import { FlowsContext, type FlowsHost } from "./context";
import { FlowGraph } from "./FlowGraph";
import { LargeFlowPath } from "./FlowPath";
import { FlowsRow } from "./FlowsRow";
import { FlowTabs, type ScoreState } from "./FlowTabs";
import { useGraphView } from "./graph-view";
import { groupFlows } from "./groups";
import { LinkList } from "./LinkList";
import { buildModel, buildStatus, countOutside, type StepView } from "./model";
import { NoFlows } from "./NoFlows";
import { PlaceBar } from "./PlaceBar";
import { Preview } from "./Preview";
import { findFlow } from "./place";
import { createPointing, PointingContext } from "./pointing";
import { StepPage } from "./StepPage";
import { usePlace } from "./use-place";

const SCORE_STATES: Record<ImportanceStatus, ScoreState> = {
	pending: "waiting",
	running: "waiting",
	failed: "failed",
	ready: "ready",
};

/** The flows of one build: the tabs, and the open step. */
export function FlowsPage({
	buildId,
	content,
	diff,
	isBuilding,
	outOfDate,
	oldScores = null,
	setViewed,
	host,
}: {
	buildId: string;
	/** It grows during a build. */
	content: FlowsContent;
	diff: readonly ParsedFileDiff[];
	/** More flows can come. */
	isBuilding: boolean;
	outOfDate: boolean;
	/** The last scores of these flows, when they are out of date. */
	oldScores?: ImportanceFile[] | null;
	setViewed: (stepIds: readonly string[], viewed: boolean) => void;
	host: FlowsHost;
}) {
	const { steps, links, flows, outsideUses, implementations, viewed } = content;
	const { drafts, discussions } = host.comments;
	const ownFlows = useMemo(
		() =>
			buildModel({
				steps,
				links,
				flows,
				outsideUses,
				implementations,
				diff,
			}),
		[steps, links, flows, outsideUses, implementations, diff],
	);
	// A new flow can change the groups, and then a place in a group is another step.
	const isGrouped = host.groupsFlows === true && !isBuilding;
	const model = useMemo(
		() => (isGrouped ? { ...ownFlows, flows: groupFlows(ownFlows) } : ownFlows),
		[ownFlows, isGrouped],
	);
	const scoreState = !outOfDate
		? SCORE_STATES[host.importance.status ?? "pending"]
		: oldScores
			? "ready"
			: "none";
	const newScores = scoreState === "ready" ? host.importance.files : null;
	const scores = outOfDate ? oldScores : newScores;
	const status = useMemo(
		() =>
			buildStatus(model, {
				diff,
				viewed,
				importance: scores,
				drafts,
				discussions,
			}),
		[model, diff, viewed, scores, drafts, discussions],
	);
	const outside = useMemo(
		() => (outOfDate ? 0 : countOutside(discussions, model, diff)),
		[outOfDate, discussions, model, diff],
	);
	const pane = useRef<HTMLElement>(null);
	useSteadyCode(pane, isGrouped);
	const { place, placeContent, important, move } = usePlace({
		buildId,
		model,
		status,
		isBuilding,
		pane,
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: A new diff has new files.
	const sources = useMemo(() => new Map<string, Promise<string>>(), [diff]);

	const pointer = useRef({ x: -1, y: -1 });
	useEffect(() => {
		// On the window, because an open menu keeps its events.
		const keep = ({ clientX, clientY }: PointerEvent) => {
			pointer.current = { x: clientX, y: clientY };
		};
		window.addEventListener("pointermove", keep, { capture: true });
		return () =>
			window.removeEventListener("pointermove", keep, { capture: true });
	}, []);
	const codeOf = useMemo(() => {
		const known = new Map<StepView["step"], ReturnType<typeof stepFiles>>();
		return ({ step }: StepView) => {
			const code = known.get(step) ?? stepFiles(step, diff);
			known.set(step, code);
			return code;
		};
	}, [diff]);
	const visit = place?.visit;
	const graphView = useGraphView();
	const at = place?.now.at;
	const found = at?.tab === "flow" ? findFlow(model.flows, at.flowId) : null;
	const flow = found?.flow;
	const graphFlow = graphView.isWanted && flow;
	const showsGraph = Boolean(graphFlow);
	// A new one for each visit, so nothing that was open stays open.
	// biome-ignore lint/correctness/useExhaustiveDependencies: The arrival belongs to the visit.
	const pointing = useMemo(() => {
		const from = place?.arrival.from;
		return createPointing(from ? { kind: "card", stepId: from } : null);
	}, [visit, showsGraph]);
	useEffect(() => () => pointing.end(), [pointing]);

	const stepId = place?.now.stepId ?? "";
	const step = model.byId.get(stepId);
	const isViewed = status.get(stepId)?.viewed ?? false;
	useFlowsScreen({
		buildId,
		stepId: step?.id ?? null,
		groupId: found?.tab.members ? found.tab.id : null,
		flowId: flow && !flow.members ? flow.id : null,
		openedBy: place?.openedBy ?? "start",
		showsGraph,
	});
	const viewedNext = () => {
		if (!isViewed) setViewed([stepId], true);
		move({ type: "next" });
	};
	useFlowsKeys({
		j: () => move({ type: "next" }),
		k: () => move({ type: "previous" }),
		b: () => move({ type: "back" }),
		g: () => {
			if (flow) graphView.setWanted(!showsGraph);
		},
		// These are about the code. The graph hides it, and a PR with no flow has none.
		...(step &&
			!showsGraph && {
				n: viewedNext,
				v: () => setViewed([stepId], !isViewed),
				x: () => {
					const toggle = pane.current?.querySelector<HTMLElement>(
						"[data-tests-toggle]",
					);
					toggle?.focus({ preventScroll: true });
					toggle?.click();
				},
			}),
	});

	if (!place || !step)
		return (
			<NoFlows
				leftOutFlows={content.leftOutFlows}
				scores={scoreState}
				host={host}
			/>
		);
	const row = {
		leftOutFlows: content.leftOutFlows,
		important,
		scores: scoreState,
		isBuilding,
	};
	return (
		<FlowsContext.Provider
			value={{
				host,
				diff,
				outOfDate,
				scores,
				model,
				status,
				place,
				placeContent,
				move,
				setViewed,
				graphView,
				showsGraph,
				pane,
				pointer,
				codeOf,
				sources,
			}}
		>
			<div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
				{/* The floating agent panel starts below these rows. */}
				<div ref={publishToPage} className="shrink-0">
					{host.groupsFlows ? (
						<FlowsRow buildId={buildId} {...row} />
					) : (
						<FlowTabs {...row} />
					)}
					<PlaceBar onViewedNext={viewedNext} />
				</div>
				<div className="relative flex min-h-0 flex-1 flex-col">
					<PointingContext.Provider value={pointing}>
						{/* The step stays, with its scroll position and an open comment. */}
						<div
							inert={showsGraph}
							className={cn(
								"flex min-h-0 flex-1 flex-col",
								showsGraph && "invisible",
							)}
						>
							<StepPage step={step} />
						</div>
						{/* Its own list for each visit, so none is still closing. */}
						<LinkList key={`${visit} ${showsGraph}`} />
						<Preview step={step} />
					</PointingContext.Provider>
					{graphFlow && found && at?.tab === "flow" && host.groupsFlows ? (
						<LargeFlowPath
							key={found.tab.id}
							tab={found.tab}
							flow={graphFlow}
							at={at}
						/>
					) : graphFlow ? (
						// A new flow starts at its own open step.
						<FlowGraph key={graphFlow.id} flow={graphFlow} />
					) : null}
				</div>
				{outside > 0 ? (
					<p className="shrink-0 border-t px-3 py-1 text-xs text-muted-foreground">
						{outside === 1
							? "1 discussion is on a line"
							: `${outside} discussions are on lines`}{" "}
						that no step shows.{" "}
						<Button
							type="button"
							variant="link"
							size="xs"
							className="h-auto px-0"
							onClick={() => host.onOpenCode()}
						>
							Open Code
						</Button>
					</p>
				) : null}
			</div>
		</FlowsContext.Provider>
	);
}

/**
 * The groups can come or go while the user reads, at the end of a build or from the
 * settings. The path and the texts above the code then have another height, so without
 * this the code would jump.
 */
function useSteadyCode(
	pane: RefObject<HTMLElement | null>,
	isGrouped: boolean,
): void {
	const wasGrouped = useRef(isGrouped);
	// During the render, the page is still as before.
	const before =
		wasGrouped.current === isGrouped ? null : firstLineInSight(pane.current);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Only this change moves the code.
	useLayoutEffect(() => {
		wasGrouped.current = isGrouped;
		if (before && pane.current)
			pane.current.scrollTop +=
				before.line.getBoundingClientRect().top - before.top;
	}, [isGrouped]);
}

/** Null at the top of the pane. The title of the step is there, and must stay in sight. */
function firstLineInSight(pane: HTMLElement | null) {
	if (!pane?.scrollTop) return null;
	const paneTop = pane.getBoundingClientRect().top;
	for (const line of pane.querySelectorAll("tr")) {
		const { top } = line.getBoundingClientRect();
		if (top >= paneTop) return { line, top };
	}
	return null;
}

/** Each key is in the tooltip of the button that does the same. */
function useFlowsKeys(actions: Readonly<Record<string, () => void>>) {
	const latest = useRef(actions);
	latest.current = actions;
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			const { target } = event;
			if (
				target instanceof Element &&
				target.closest("input, textarea, select, [contenteditable='true']")
			)
				return;
			// The focus can be outside an open dialog or menu.
			if (
				document.querySelector(":is([role='dialog'], [role='menu'])[data-open]")
			)
				return;
			latest.current[event.key]?.();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);
}
