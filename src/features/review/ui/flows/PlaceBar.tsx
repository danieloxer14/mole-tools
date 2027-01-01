import { cn } from "cn";
import {
	ArrowLeft,
	ArrowRight,
	ChevronRight,
	CornerUpLeft,
	Network,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { useFlowsContext } from "./context";
import { StepName, WithHint } from "./parts";
import { findFlow, isSideTrip, nextTarget, previousTarget } from "./place";

/** The last places to show. The rest is one press of Back away. */
const TRAIL_LENGTH = 2;

/** A button that is off, and whose tooltip says why. */
const OFF = "aria-disabled:opacity-50";

/** Where the user is, how they got there, and how to go on. */
export function PlaceBar({ onViewedNext }: { onViewedNext: () => void }) {
	const {
		host,
		model,
		status,
		place,
		placeContent,
		move,
		graphView,
		showsGraph,
	} = useFlowsContext();
	const { at } = place.now;
	const isInFlow = at.tab === "flow";
	const found = isInFlow ? findFlow(model.flows, at.flowId) : null;
	const stop = isInFlow ? (found?.flow.members ? " step" : " stop") : "";
	const stepOf = (id: string | undefined) => model.byId.get(id ?? "");
	const step = stepOf(place.now.stepId);
	if (!step) return null;
	const isAway = isSideTrip(place, placeContent);
	const previous = previousTarget(place, placeContent);
	const next = nextTarget(place, placeContent);
	const previousStep = stepOf(previous?.stepId);
	const nextStep = stepOf(next?.stepId);
	const lastStep = stepOf(place.trail.at(-1)?.stepId);
	const trail = place.trail
		.map(({ stepId }, index) => ({ target: stepOf(stepId), index }))
		.slice(-TRAIL_LENGTH);
	return (
		<div className="flex shrink-0 items-center gap-2 border-b py-1 pr-[calc(0.75rem+var(--agent-panel-cover,0px))] pl-3 text-xs">
			<WithHint
				hint={lastStep ? <StepName step={lastStep} /> : "Back"}
				shortcut="B"
			>
				<Button
					type="button"
					variant="outline"
					size="xs"
					aria-keyshortcuts="B"
					disabled={!lastStep}
					onClick={() => move({ type: "back" })}
				>
					<CornerUpLeft aria-hidden />
					Back
				</Button>
			</WithHint>
			<WithHint
				hint={
					!isInFlow
						? "This list is not a flow, so it has no graph"
						: showsGraph
							? "Show the code"
							: host.groupsFlows
								? "Show the path large, with every description"
								: "Show the graph of this flow"
				}
				shortcut="G"
			>
				<Button
					type="button"
					variant={showsGraph ? "default" : "outline"}
					size="icon-xs"
					aria-label="Graph"
					aria-pressed={showsGraph}
					aria-keyshortcuts="G"
					className={OFF}
					disabled={!isInFlow}
					focusableWhenDisabled
					onClick={() => graphView.setWanted(!showsGraph)}
				>
					<Network aria-hidden className="-rotate-90" />
				</Button>
			</WithHint>
			<nav aria-label="Where you are" className="min-w-0 flex-1">
				<ol className="flex min-w-0 items-center gap-1">
					{trail.map(({ target, index }, shown) =>
						target ? (
							<li
								key={index}
								className={cn(
									"hidden min-w-0 shrink items-center gap-1 text-muted-foreground",
									shown === trail.length - 1
										? "@min-[52rem]:flex"
										: "@min-[72rem]:flex",
								)}
							>
								<WithHint
									hint={
										<>
											Back to <StepName step={target} />
										</>
									}
								>
									<button
										type="button"
										className="max-w-44 min-w-0 truncate rounded px-1 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
										onClick={() => move({ type: "back", trailIndex: index })}
									>
										{target.label} {target.step.title}
									</button>
								</WithHint>
								<ChevronRight className="size-3 shrink-0" aria-hidden />
							</li>
						) : null,
					)}
					<li aria-current="step" className="min-w-0 truncate px-1 font-medium">
						<StepName step={step} />
					</li>
				</ol>
			</nav>
			<WithHint
				hint={previousStep ? <StepName step={previousStep} /> : "Previous"}
				shortcut="K"
			>
				<Button
					type="button"
					variant="outline"
					size="xs"
					aria-keyshortcuts="K"
					disabled={!previous}
					onClick={() => move({ type: "previous" })}
				>
					<ArrowLeft aria-hidden />
					{isAway ? "Return to" : `Previous${stop}`} {previousStep?.label}
				</Button>
			</WithHint>
			<WithHint
				hint={nextStep ? <StepName step={nextStep} /> : "Next"}
				shortcut="J"
			>
				<Button
					type="button"
					variant="outline"
					size="xs"
					aria-keyshortcuts="J"
					disabled={!next}
					onClick={() => move({ type: "next" })}
				>
					{next?.opensTab
						? next.at.tab === "flow"
							? next.at.flowId === found?.tab.id
								? "Whole group"
								: findFlow(model.flows, next.at.flowId)?.flow.members
									? "Next group"
									: "Next flow"
							: "Other changes"
						: `${isAway ? "Go on with" : `Next${stop}`} ${nextStep?.label ?? ""}`}
					<ArrowRight aria-hidden />
				</Button>
			</WithHint>
			<WithHint
				hint={
					showsGraph
						? "Open the code of this step first. The graph does not show it."
						: "Mark this step as viewed, and go on"
				}
				shortcut="N"
			>
				<Button
					type="button"
					size="xs"
					aria-keyshortcuts="N"
					className={OFF}
					disabled={showsGraph || (!next && status.get(step.id)?.viewed)}
					focusableWhenDisabled
					onClick={onViewedNext}
				>
					Viewed, next
					<ArrowRight aria-hidden />
				</Button>
			</WithHint>
		</div>
	);
}
