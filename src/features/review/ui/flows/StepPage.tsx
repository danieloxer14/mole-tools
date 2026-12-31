import { useLayoutEffect } from "react";
import { FileSummary } from "../components/FileSummary";
import { useFlowsContext } from "./context";
import type { StepView } from "./model";
import { CommentCount, StepName } from "./parts";
import { StepDiff } from "./StepDiff";

/** The open step: its texts and its code. */
export function StepPage({ step }: { step: StepView }) {
	const { place, pane, host, status } = useFlowsContext();
	const own = status.get(step.id);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Each move sets the scroll position once.
	useLayoutEffect(() => {
		const element = pane.current;
		if (!element) return;
		element.scrollTop = place.now.scroll;
		// The pressed button can be gone. Without this, the keyboard has no place.
		if (document.activeElement === document.body)
			element.focus({ preventScroll: true });
	}, [place.visit]);
	return (
		<section
			ref={pane}
			aria-label="Open step"
			// biome-ignore lint/a11y/noNoninteractiveTabindex: The keyboard scrolls the diff from here.
			tabIndex={0}
			className="min-h-0 min-w-0 flex-1 overflow-y-auto outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
		>
			<div key={step.id}>
				<div className="flex items-center gap-2 px-4 pt-1 pb-1.5">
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
					<p className="px-4 pb-1.5 text-xs text-muted-foreground">
						Made without AI
					</p>
				) : null}
				<StepDiff step={step} />
			</div>
		</section>
	);
}
