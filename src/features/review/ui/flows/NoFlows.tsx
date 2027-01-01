import type { LeftOutFlow } from "../../flows/schema";
import { Button } from "../components/ui/button";
import type { FlowsHost } from "./context";
import { LeftOutFlows, type ScoreState } from "./FlowTabs";
import { Centered } from "./parts";

const SCORE_NOTES: Partial<Record<ScoreState, string>> = {
	waiting:
		"The importance scores are not ready yet. Important changes show here when they are.",
	failed:
		"The importance scores failed, so important changes cannot show here.",
};

/** The page when there is no flow, and no important change to show. */
export function NoFlows({
	leftOutFlows,
	scores,
	host: { importance, onOpenCode },
}: {
	leftOutFlows: readonly LeftOutFlow[];
	scores: ScoreState;
	host: FlowsHost;
}) {
	return (
		<Centered>
			<p>This PR has no flows. Read its changes in the Code tab.</p>
			{leftOutFlows.length > 0 ? (
				<div className="text-xs text-muted-foreground">
					<p>These behaviours have no flow:</p>
					<LeftOutFlows flows={leftOutFlows} />
				</div>
			) : null}
			{SCORE_NOTES[scores] ? (
				<p role="status" className="text-xs text-muted-foreground">
					{SCORE_NOTES[scores]}
				</p>
			) : null}
			<div className="flex gap-2">
				<Button type="button" onClick={() => onOpenCode()}>
					Open Code
				</Button>
				{scores === "failed" && importance.canRetry ? (
					<Button type="button" variant="outline" onClick={importance.retry}>
						Retry
					</Button>
				) : null}
			</div>
		</Centered>
	);
}
