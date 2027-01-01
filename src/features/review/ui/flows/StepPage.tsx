import { cn } from "cn";
import { useLayoutEffect, useState } from "react";
import { FileSummary } from "../components/FileSummary";
import { ReviewSplitter } from "../components/ReviewSplitter";
import { useFlowsContext } from "./context";
import { LinkedSteps } from "./LinkedSteps";
import type { StepView } from "./model";
import { CommentCount, StepLink, StepName } from "./parts";
import { usePointingStore } from "./pointing";
import { StepContexts } from "./StepContexts";
import { StepDiff } from "./StepDiff";
import { StepTests, TestsToggle } from "./StepTests";
import { useSideColumns } from "./side-columns";
import { useArrival } from "./use-arrival";

/**
 * The open step, with the code that needs it and the code that it needs. In a wide view they
 * are on two sides. In a narrow one they share the left side, so the code stays readable.
 */
export function StepPage({ step }: { step: StepView }) {
	const { place, pane, host, status, showsGraph } = useFlowsContext();
	const store = usePointingStore();
	const { style, splitterProps } = useSideColumns();
	// It stays when the user goes to another step.
	const [showsAllContexts, setShowsAllContexts] = useState(false);
	const own = status.get(step.id);
	const hasCallers = step.callers.length + step.outsideUses.length > 0;
	const hasNeeds = step.needs.length > 0;
	const isAlone = !hasCallers && !hasNeeds;
	useArrival(pane, place);
	useLayoutEffect(() => {
		// The focus was on a node, which is gone with the graph.
		if (!showsGraph && document.activeElement === document.body)
			pane.current?.focus({ preventScroll: true });
	}, [showsGraph, pane]);
	return (
		<div
			style={style}
			className={cn(
				"grid min-h-0 flex-1 [--pane-cover:var(--agent-panel-cover,0px)]",
				!isAlone && [
					"grid-cols-[minmax(0,var(--left))_auto_minmax(30rem,1fr)] grid-rows-[fit-content(50%)_minmax(0,1fr)]",
					"@min-[72rem]:grid-cols-[minmax(0,var(--wide-left))_auto_minmax(30rem,1fr)_auto_minmax(0,var(--wide-right))] @min-[72rem]:grid-rows-[minmax(0,1fr)]",
					// The floating agent panel hides the right side first, and then the code.
					"@min-[72rem]:[--pane-cover:max(0px,var(--agent-panel-cover,0px)_-_var(--wide-right)_-_0.5rem)]",
					hasCallers ? "[--wide-left:var(--left)]" : "[--wide-left:10rem]",
					hasNeeds ? "[--wide-right:var(--right)]" : "[--wide-right:10rem]",
				],
			)}
		>
			{isAlone ? null : (
				<>
					<LinkedSteps
						key={`callers-${step.id}`}
						step={step}
						side="from"
						className="col-start-1 row-start-1"
					/>
					<div className="col-start-2 row-start-1 row-end-3 @min-[72rem]:row-end-2">
						<ReviewSplitter
							aria-label="Resize the left side"
							{...splitterProps("left")}
						/>
					</div>
				</>
			)}
			<section
				ref={pane}
				aria-label="Open step"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: The keyboard scrolls the diff from here.
				tabIndex={0}
				onScroll={() => store.send({ type: "closePreview" })}
				className={cn(
					"flows-pane relative isolate min-h-0 min-w-0 overflow-y-auto outline-none [--agent-panel-cover:var(--pane-cover)] focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
					!isAlone &&
						"col-start-3 row-start-1 row-end-3 @min-[72rem]:row-end-2",
				)}
			>
				<div key={step.id}>
					<div className="space-y-1 px-4 pt-1 pb-1.5">
						<div className="flex items-center gap-2">
							<FileSummary
								{...step.step.texts}
								heading="h2"
								title={<StepName step={step} />}
								open={host.summaryOpen}
								onOpenChange={host.onSummaryOpenChange}
								className="min-w-0 flex-1"
							/>
							{own ? <CommentCount status={own} /> : null}
						</div>
						{step.step.source === "app" ? (
							<p className="text-xs text-muted-foreground">Made without AI</p>
						) : null}
						{isAlone ? <AloneNote step={step} /> : null}
						<StepContexts
							stepId={step.id}
							showsAll={showsAllContexts}
							onShowAllChange={setShowsAllContexts}
						/>
					</div>
					<StepDiff step={step} tests={<TestsToggle step={step} />} />
					<StepTests step={step} />
				</div>
			</section>
			{isAlone ? null : (
				<>
					<div className="col-start-4 row-start-1 hidden @min-[72rem]:block">
						<ReviewSplitter
							aria-label="Resize the right side"
							{...splitterProps("right")}
						/>
					</div>
					<LinkedSteps
						key={`needs-${step.id}`}
						step={step}
						side="to"
						className="col-start-1 row-start-2 border-t @min-[72rem]:col-start-5 @min-[72rem]:row-start-1 @min-[72rem]:border-t-0"
					/>
				</>
			)}
		</div>
	);
}

const SAME_FILE_STEPS = 3;

/** Says that nothing is linked, and offers other steps of the same file. */
function AloneNote({ step }: { step: StepView }) {
	const { model } = useFlowsContext();
	const sameFile = model.steps
		.filter(
			(other) =>
				other.id !== step.id &&
				other.host === null &&
				other.step.source !== "rest" &&
				other.paths.some((path) => step.paths.includes(path)),
		)
		.slice(0, SAME_FILE_STEPS);
	return (
		<div className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-xs text-muted-foreground">
			<span>
				{step.step.source === "rest"
					? "These changes are in no other step, so they have no links."
					: "No link was found from this step to other code in the PR."}
			</span>
			{sameFile.length > 0 ? (
				<>
					<span>In the same file:</span>
					{sameFile.map((other) => (
						<StepLink key={other.id} step={other} />
					))}
				</>
			) : null}
		</div>
	);
}
