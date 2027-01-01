import { Fragment } from "react";
import { Button } from "../components/ui/button";
import { useFlowsContext } from "./context";
import { flowLetter } from "./groups";
import { type FlowView, placeKey } from "./model";
import { StepName, WithHint } from "./parts";
import { findFlow } from "./place";
import {
	type StepContext,
	stepContexts,
	type Visit,
	type VisitArrival,
	visitArrival,
	waysThrough,
} from "./step-contexts";

const LINK = "h-auto px-0 text-xs font-normal tabular-nums";

/**
 * What the flows of a group do at the open step. At first one entry for each way through
 * the step, or only the flow that the user follows.
 */
export function StepContexts({
	stepId,
	showsAll,
	onShowAllChange,
}: {
	stepId: string;
	showsAll: boolean;
	onShowAllChange: (showsAll: boolean) => void;
}) {
	const { place, placeContent } = useFlowsContext();
	const { at } = place.now;
	const found =
		at.tab === "flow" ? findFlow(placeContent.flows, at.flowId) : null;
	const members = found?.tab.members ?? [];
	const contexts = stepContexts(members, stepId);
	if (contexts.length === 0) return null;
	const followed = contexts.filter(({ flow }) => flow === found?.flow);
	const ways = waysThrough(contexts);
	const visitCount = contexts.reduce(
		(sum, { visits }) => sum + visits.length,
		0,
	);
	const hasMore = visitCount > (followed[0]?.visits.length ?? ways.length);
	return (
		<section
			aria-label="What the flows do here"
			className="flex items-start gap-3 border-l-2 pl-2 text-xs"
		>
			{showsAll || followed.length > 0 ? (
				<ul className="min-w-0 flex-1 space-y-1">
					{(showsAll ? contexts : followed).map((context) => (
						<li key={context.flow.id}>
							<AllVisits context={context} members={members} />
						</li>
					))}
				</ul>
			) : (
				<ul className="min-w-0 flex-1">
					{ways.map(({ flows, visit, otherNotes }) => (
						<li key={`${visit.from} ${visit.to}`}>
							{flows.map((flow, index) => (
								<Fragment key={flow.id}>
									{index > 0 ? ", " : ""}
									<FlowName flow={flow} members={members} />
								</Fragment>
							))}
							: {visit.note}
							<span className="ml-2 text-muted-foreground">
								{otherNotes > 0 ? (
									<>
										<Button
											type="button"
											variant="link"
											className={`${LINK} text-muted-foreground`}
											onClick={() => onShowAllChange(true)}
										>
											+{otherNotes} {otherNotes === 1 ? "note" : "notes"}
										</Button>
										{" · "}
									</>
								) : null}
								<Route visit={visit} isShort />
							</span>
						</li>
					))}
				</ul>
			)}
			{hasMore ? (
				<Button
					type="button"
					variant="link"
					aria-expanded={showsAll}
					className={`${LINK} text-muted-foreground`}
					onClick={() => onShowAllChange(!showsAll)}
				>
					{showsAll ? "Show fewer" : `All ${visitCount} visits`}
				</Button>
			) : null}
		</section>
	);
}

function FlowName({
	flow,
	members,
}: {
	flow: FlowView;
	members: readonly FlowView[];
}) {
	return (
		<span className="font-medium text-foreground">
			<span className="text-muted-foreground">{flowLetter(members, flow)}</span>{" "}
			{flow.name}
		</span>
	);
}

function AllVisits({
	context: { flow, visits },
	members,
}: {
	context: StepContext;
	members: readonly FlowView[];
}) {
	return (
		<>
			<FlowName flow={flow} members={members} />
			<ol>
				{visits.map((visit) => (
					<li key={visit.stop} className="flex flex-wrap gap-x-3">
						<span>{visit.note}</span>
						<span className="flex gap-x-3 text-muted-foreground">
							<span className="tabular-nums">
								Stop {visit.stop} of {flow.stops.length}
							</span>
							<Route visit={visit} />
						</span>
					</li>
				))}
			</ol>
		</>
	);
}

/** Where a flow comes from, with the line that leads here, and where it goes. */
function Route({
	visit,
	isShort = false,
}: {
	visit: Visit;
	/** The step before opens at the line, and there is no second link. */
	isShort?: boolean;
}) {
	const { model, move } = useFlowsContext();
	const arrival = visitArrival(model, visit);
	const line = arrival?.line;
	return (
		<span className={isShort ? undefined : "whitespace-nowrap"}>
			{arrival && visit.from ? (
				<>
					{arrival.word}{" "}
					<StepNumber id={visit.from} line={isShort ? line : null} />
					{line && !isShort ? (
						<>
							,{" "}
							<WithHint hint={placeKey(line.at)}>
								<Button
									type="button"
									variant="link"
									className={LINK}
									onClick={() =>
										move({ type: "open", stepId: line.stepId, line: line.at })
									}
								>
									line {line.at.line}
								</Button>
							</WithHint>
						</>
					) : null}
				</>
			) : (
				"Starts here"
			)}
			{visit.to ? (
				<>
					{isShort ? " → " : " · then "}
					<StepNumber id={visit.to} />
				</>
			) : (
				" · ends here"
			)}
		</span>
	);
}

function StepNumber({
	id,
	line = null,
}: {
	id: string;
	/** A press goes to this line, and not to the top of the step. */
	line?: VisitArrival["line"];
}) {
	const { model, move } = useFlowsContext();
	const step = model.byId.get(id);
	if (!step) return null;
	return (
		<WithHint
			hint={
				<>
					<StepName step={step} />
					{line ? <p>Opens {placeKey(line.at)}</p> : null}
				</>
			}
		>
			<Button
				type="button"
				variant="link"
				className={LINK}
				onClick={() =>
					move({
						type: "open",
						stepId: line?.stepId ?? id,
						line: line?.at,
					})
				}
			>
				{step.label}
			</Button>
		</WithHint>
	);
}
