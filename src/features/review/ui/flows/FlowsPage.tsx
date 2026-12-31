import { cn } from "cn";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import type { FlowsContent } from "../../flows/schema";
import { stepFiles } from "../../flows/step-lines";
import { Button } from "../components/ui/button";
import { publishToPage } from "../diff/DiffHeader";
import { FlowsContext, type FlowsHost } from "./context";
import { FlowGraph } from "./FlowGraph";
import { FlowTabs } from "./FlowTabs";
import { useGraphView } from "./graph-view";
import { LinkList } from "./LinkList";
import { buildModel, buildStatus, countOutside, type StepView } from "./model";
import { PlaceBar } from "./PlaceBar";
import { Preview } from "./Preview";
import {
	movePlace,
	type PlaceAction,
	type PlaceContent,
	readPlace,
	savePlace,
	startPlace,
} from "./place";
import { createPointing, PointingContext } from "./pointing";
import { StepPage } from "./StepPage";

/** The flows of one build: the tabs, and the open step. */
export function FlowsPage({
	buildId,
	content,
	diff,
	outOfDate,
	setViewed,
	host,
}: {
	buildId: string;
	/** With at least one flow. It grows during a build. */
	content: FlowsContent;
	diff: readonly ParsedFileDiff[];
	outOfDate: boolean;
	setViewed: (stepIds: readonly string[], viewed: boolean) => void;
	host: FlowsHost;
}) {
	const { steps, links, flows, outsideUses, implementations, viewed } = content;
	const { drafts, discussions } = host.comments;
	const model = useMemo(
		() => buildModel({ steps, links, flows, outsideUses, implementations }),
		[steps, links, flows, outsideUses, implementations],
	);
	const scores =
		host.importance.status === "ready" && !outOfDate
			? host.importance.files
			: null;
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
	const placeContent: PlaceContent = useMemo(
		() => ({ flows: model.flows, byId: model.byId, important: [] }),
		[model],
	);
	const [place, setPlace] = useState(
		() =>
			readPlace(sessionStorage, buildId, placeContent) ??
			startPlace(placeContent),
	);
	const pane = useRef<HTMLElement>(null);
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
	const flow =
		at?.tab === "flow" && model.flows.find(({ id }) => id === at.flowId);
	const graphFlow = graphView.isWanted && flow;
	const showsGraph = Boolean(graphFlow);
	// A new one for each visit, so nothing that was open stays open.
	// biome-ignore lint/correctness/useExhaustiveDependencies: The arrival belongs to the visit.
	const pointing = useMemo(() => {
		const from = place?.arrival.from;
		return createPointing(from ? { kind: "card", stepId: from } : null);
	}, [visit, showsGraph]);
	useEffect(() => () => pointing.end(), [pointing]);

	const latest = useRef({ place, placeContent });
	latest.current = { place, placeContent };
	const move = useCallback((action: PlaceAction) => {
		const { place, placeContent } = latest.current;
		if (!place) return;
		const scroll = pane.current?.scrollTop ?? 0;
		const left = movePlace(place, { type: "scrolled", scroll }, placeContent);
		const next = movePlace(left, action, placeContent);
		// Two moves can come before the next render.
		latest.current.place = next;
		setPlace(next);
	}, []);
	// A layout effect, because the pane is gone when other effects end.
	useLayoutEffect(() => {
		const save = () => {
			const { place } = latest.current;
			if (!place) return;
			const scroll = pane.current?.scrollTop ?? place.now.scroll;
			savePlace(sessionStorage, buildId, {
				...place,
				now: { ...place.now, scroll },
			});
		};
		window.addEventListener("pagehide", save);
		return () => {
			window.removeEventListener("pagehide", save);
			save();
		};
	}, [buildId]);

	const stepId = place?.now.stepId ?? "";
	const isViewed = status.get(stepId)?.viewed ?? false;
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
		// These are about the code, which the graph hides.
		...(!showsGraph && {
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

	const step = model.byId.get(stepId);
	if (!place || !step) return null;
	return (
		<FlowsContext.Provider
			value={{
				host,
				diff,
				outOfDate,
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
					<FlowTabs leftOutFlows={content.leftOutFlows} />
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
					{graphFlow ? (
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
