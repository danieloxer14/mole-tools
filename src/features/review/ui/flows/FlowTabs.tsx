import { cn } from "cn";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import type { LeftOutFlow } from "../../flows/schema";
import { ProgressBar } from "../components/ProgressBar";
import { Button } from "../components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Spinner } from "../components/ui/spinner";
import {
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "../components/ui/tabs";
import { useFlowsContext } from "./context";
import {
	type FlowView,
	type StepView,
	type StopView,
	viewedCount,
} from "./model";
import { ImportanceEdge, StepName, ViewedMark, WithHint } from "./parts";
import { isSideTrip, type TabId } from "./place";
import { useHiddenTabs } from "./use-hidden-tabs";
import type { ImportantView } from "./use-place";

const TAB = "h-7 gap-1.5 px-2.5 text-xs @min-[72rem]:px-3 @min-[72rem]:text-sm";
const PILL = "flex items-center gap-1 rounded-4xl bg-muted p-0.5";
const NOTE =
	"shrink-0 rounded text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";
const ROW =
	"flex items-stretch gap-0.5 overflow-x-auto px-3 py-1.5 text-xs [scrollbar-width:none]";
const IMPORTANT_TAB = "important";
const IMPORTANT_NAME = "Other important changes";

/** If the scores are there. Flows that are out of date have none. */
export type ScoreState = "waiting" | "failed" | "ready" | "none";

/**
 * One tab for each flow, and then the important changes that no flow has. The row below has
 * the steps of the open tab.
 */
export function FlowTabs({
	leftOutFlows,
	important,
	scores,
	isBuilding,
}: {
	leftOutFlows: readonly LeftOutFlow[];
	important: ImportantView;
	scores: ScoreState;
	/** More flows can come, so nobody knows yet what no flow has. */
	isBuilding: boolean;
}) {
	const { model, status, place, placeContent, move, host } = useFlowsContext();
	const { at } = place.now;
	const flow =
		at.tab === "flow" ? model.flows.find(({ id }) => id === at.flowId) : null;
	const shownIds = flow ? flow.stepIds : placeContent.important;
	const { viewed, total } = viewedCount(shownIds, status);
	const box = useRef<HTMLDivElement>(null);
	const { hidden, onScroll } = useHiddenTabs(box, flow?.id ?? null, status);
	const listed = [...important.first, ...important.reachable];
	const inList = viewedCount(listed, status);
	const value = flow?.id ?? IMPORTANT_TAB;
	return (
		<Tabs
			value={value}
			onValueChange={(id: string) => move({ type: "openTab", tab: tabOf(id) })}
			className="shrink-0 gap-0"
		>
			<div className="flex items-center gap-3 border-b px-3 py-1">
				{/* Its boxes are in the row, so the button for more flows can be between them. */}
				<TabsList aria-label="Flows" className="contents">
					{model.flows.length > 0 ? (
						<div className={cn(PILL, "min-w-24 shrink")}>
							<div
								ref={box}
								onScroll={onScroll}
								className={cn(
									"flex min-w-0 gap-1 overflow-x-auto rounded-4xl [scrollbar-width:none]",
									hidden.isCutLeft &&
										"mask-l-from-[calc(100%-2rem)] mask-l-to-100%",
									hidden.isCutRight &&
										"mask-r-from-[calc(100%-2rem)] mask-r-to-100%",
								)}
							>
								{model.flows.map(({ id, name, stops, stepIds }) => {
									const count = viewedCount(stepIds, status);
									return (
										<WithHint
											key={id}
											hint={`${name}. ${stops.length} stops. ${count.viewed} of ${count.total} steps viewed.`}
										>
											<TabsTrigger
												value={id}
												data-tab={id}
												className={cn(TAB, "shrink-0")}
											>
												{name}
												{count.viewed === count.total ? <ViewedMark /> : null}
											</TabsTrigger>
										</WithHint>
									);
								})}
							</div>
						</div>
					) : null}
					{listed.length > 0 ? (
						<div className={cn(PILL, "order-2 shrink-0")}>
							<WithHint hint={importantHint(important)}>
								<TabsTrigger value={IMPORTANT_TAB} className={TAB}>
									{IMPORTANT_NAME}
									{inList.viewed === inList.total ? <ViewedMark /> : null}
								</TabsTrigger>
							</WithHint>
						</div>
					) : null}
				</TabsList>
				<MoreFlows ids={hidden.ids} />
				{isBuilding ? null : (
					<div className="order-3 flex shrink-0 items-center gap-3">
						<ScoreNote scores={scores} hasTab={listed.length > 0} />
						{important.others > 0 ? (
							<WithHint
								hint={`${onlyInCode(important.others, scores)}. Open Code.`}
							>
								<button
									type="button"
									className={cn(NOTE, "hover:text-foreground hover:underline")}
									onClick={() => host.onOpenCode()}
								>
									<ByWidth
										wide={onlyInCode(important.others, scores)}
										narrow={`${important.others} only in Code`}
									/>
								</button>
							</WithHint>
						) : null}
					</div>
				)}
				{leftOutFlows.length > 0 ? (
					<WithHint
						hint={
							<>
								<LeftOutFlows flows={leftOutFlows} />
								<p>Read their code in the Code tab.</p>
							</>
						}
					>
						<button type="button" className={cn(NOTE, "order-3")}>
							<ByWidth
								wide={
									leftOutFlows.length === 1
										? "1 behaviour has no flow"
										: `${leftOutFlows.length} behaviours have no flow`
								}
								narrow={`${leftOutFlows.length} without a flow`}
							/>
						</button>
					</WithHint>
				) : null}
				<div
					// Nobody knows the other steps of the list before the scores are there.
					hidden={at.tab === "important" && scores !== "ready"}
					className="order-4 ml-auto flex shrink-0 items-center gap-3 text-xs tabular-nums [&[hidden]]:hidden"
				>
					<span>
						{at.tab === "flow"
							? `Stop ${at.stop + 1} of ${flow?.stops.length}`
							: `Change ${placeContent.important.indexOf(at.stepId) + 1} of ${total}`}
					</span>
					<ProgressBar
						className="hidden w-20 @min-[72rem]:block"
						label={flow ? "Steps of this flow viewed" : "Changes viewed"}
						value={viewed}
						max={total}
					/>
					<WithHint
						hint={
							flow
								? `${viewed} of ${total} viewed. Each step of this flow counts once. Its tests, and steps outside the flow, are not in the number.`
								: `${viewed} of ${total} viewed. Only the changes in this row are in the number.`
						}
					>
						<span>
							<ByWidth
								wide={leftText(total - viewed, total, flow !== null)}
								narrow={
									viewed === total ? "All viewed" : `${total - viewed} left`
								}
							/>
						</span>
					</WithHint>
				</div>
			</div>
			<TabsContent value={value} tabIndex={-1} className="border-b">
				{at.tab === "important" ? (
					<ImportantSteps important={important} current={at.stepId} />
				) : flow ? (
					<StopList key={flow.id} flow={flow} current={at.stop} />
				) : null}
			</TabsContent>
		</Tabs>
	);
}

const tabOf = (id: string): TabId =>
	id === IMPORTANT_TAB ? { tab: "important" } : { tab: "flow", flowId: id };

const importantHint = ({ first, reachable }: ImportantView) =>
	[
		first.length > 0
			? `${first.length} important ${first.length === 1 ? "change" : "changes"} that nothing in a flow leads to.`
			: "",
		reachable.length > 0
			? `${reachable.length} that a card or a test in a flow leads to.`
			: "",
	]
		.filter(Boolean)
		.join(" ");

function onlyInCode(count: number, scores: ScoreState): string {
	const [changes, are] = count === 1 ? ["change", "is"] : ["changes", "are"];
	return scores === "ready"
		? `${count} smaller ${changes} ${are} only in Code`
		: `${count} ${changes} ${are} in no flow`;
}

function leftText(left: number, total: number, isFlow: boolean): string {
	if (isFlow)
		return left === 0
			? "All steps of this flow viewed"
			: `${left} of ${total} steps left in this flow`;
	return left === 0 ? "All of these viewed" : `${left} of ${total} left here`;
}

/** The row has little space, and the names of the flows need it most. */
function ByWidth({ wide, narrow }: { wide: string; narrow: string }) {
	return (
		<>
			<span className="@min-[100rem]:hidden">{narrow}</span>
			<span className="hidden @min-[100rem]:inline">{wide}</span>
		</>
	);
}

/** The flows that do not fit in the row. */
function MoreFlows({ ids }: { ids: readonly string[] }) {
	const { model, status, move } = useFlowsContext();
	if (ids.length === 0) return null;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						type="button"
						variant="outline"
						size="xs"
						className="order-1"
					/>
				}
			>
				{ids.length} more {ids.length === 1 ? "flow" : "flows"}
				<ChevronDown aria-hidden />
			</DropdownMenuTrigger>
			<DropdownMenuContent className="w-auto max-w-96 rounded-xl">
				{model.flows
					.filter(({ id }) => ids.includes(id))
					.map(({ id, name, stepIds }) => {
						const { viewed, total } = viewedCount(stepIds, status);
						return (
							<DropdownMenuItem
								key={id}
								className="rounded-md"
								onClick={() => move({ type: "openTab", tab: tabOf(id) })}
							>
								<span className="flex-1">{name}</span>
								{viewed === total ? <ViewedMark /> : null}
							</DropdownMenuItem>
						);
					})}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Says why the last tab is not there yet, or not complete. */
function ScoreNote({
	scores,
	hasTab,
}: {
	scores: ScoreState;
	hasTab: boolean;
}) {
	const { host } = useFlowsContext();
	if (scores !== "waiting" && scores !== "failed") return null;
	const name = hasTab ? "" : `${IMPORTANT_NAME}: `;
	return (
		<span
			role="status"
			className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
		>
			{scores === "waiting" ? (
				<>
					<Spinner aria-hidden role="presentation" className="size-3" />
					{name}waiting for the scores
				</>
			) : (
				<>
					{name}the scores failed
					{host.importance.canRetry ? (
						<Button
							type="button"
							variant="outline"
							size="xs"
							onClick={host.importance.retry}
						>
							Retry
						</Button>
					) : null}
				</>
			)}
		</span>
	);
}

/** Brings the current step into sight in its row. */
function useCurrentInSight(
	current: number | string,
): RefObject<HTMLButtonElement | null> {
	const button = useRef<HTMLButtonElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: A new step must come into view.
	useEffect(() => {
		const list = button.current?.closest("ol");
		if (!button.current || !list) return;
		// Not `scrollIntoView`: it also scrolls the app around this list.
		const box = button.current.getBoundingClientRect();
		const listBox = list.getBoundingClientRect();
		list.scrollLeft +=
			box.left - listBox.left - (listBox.width - box.width) / 2;
	}, [current]);
	return button;
}

/** One step in the row of a tab. */
function RowStep({
	step,
	buttonRef,
	children,
	onOpen,
}: {
	step: StepView;
	/** Only the current step has it. */
	buttonRef: RefObject<HTMLButtonElement | null> | null;
	children: ReactNode;
	onOpen: () => void;
}) {
	const { status, place, placeContent } = useFlowsContext();
	const { importance, viewed } = status.get(step.id) ?? {};
	const isCurrent = buttonRef !== null;
	const isAway = isSideTrip(place, placeContent);
	return (
		<WithHint hint={<StepName step={step} />}>
			<button
				ref={buttonRef}
				type="button"
				aria-current={isCurrent ? "step" : undefined}
				className={cn(
					"relative flex h-full min-w-0 flex-1 items-center gap-1 overflow-hidden rounded-md border py-1 pr-2 pl-3 text-left leading-tight outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/40",
					isCurrent && "border-primary ring-1 ring-primary",
					isCurrent && !isAway && "bg-accent font-medium",
					isCurrent && isAway && "border-dashed ring-0",
				)}
				onClick={onOpen}
			>
				{importance ? <ImportanceEdge score={importance.score} /> : null}
				<span className="line-clamp-2 flex-1">
					<span className="font-normal text-muted-foreground tabular-nums">
						{step.label}
					</span>{" "}
					{children}
				</span>
				{viewed ? <ViewedMark /> : null}
			</button>
		</WithHint>
	);
}

function StopList({ flow, current }: { flow: FlowView; current: number }) {
	const { model, move } = useFlowsContext();
	const currentStop = useCurrentInSight(current);
	return (
		<ol aria-label={`Stops of ${flow.name}`} className={ROW}>
			{flow.stops.map(({ stepId, note, arrival, way }, stop) => {
				const step = model.byId.get(stepId);
				return step ? (
					<li
						// biome-ignore lint/suspicious/noArrayIndexKey: A step can be in a flow twice, and the stops never move.
						key={stop}
						className="flex min-w-48 flex-1 items-center gap-0.5"
					>
						{arrival ? <FlowArrow arrival={arrival} way={way} /> : null}
						<RowStep
							step={step}
							buttonRef={stop === current ? currentStop : null}
							onOpen={() =>
								move({
									type: "goToStop",
									at: { tab: "flow", flowId: flow.id, stop },
								})
							}
						>
							{note}
						</RowStep>
					</li>
				) : null;
			})}
		</ol>
	);
}

/** The steps that nothing leads to, and then the others behind a fold. */
function ImportantSteps({
	important: { first, reachable, isUnfolded, setUnfolded },
	current,
}: {
	important: ImportantView;
	current: string;
}) {
	const { model, status, move } = useFlowsContext();
	const currentStep = useCurrentInSight(current);
	const rows = (ids: readonly string[]) =>
		ids.map((id) => {
			const step = model.byId.get(id);
			return step ? (
				<li key={id} className="flex max-w-80 min-w-48 flex-1 items-center">
					<RowStep
						step={step}
						buttonRef={id === current ? currentStep : null}
						onOpen={() =>
							move({ type: "goToStop", at: { tab: "important", stepId: id } })
						}
					>
						{step.step.title}
					</RowStep>
				</li>
			) : null;
		});
	const { viewed, total } = viewedCount(reachable, status);
	const left = viewed === total ? "all viewed" : `${total - viewed} left`;
	const foldText = `${total} ${first.length > 0 ? "more " : ""}that a card leads to, ${left}`;
	return (
		<ol aria-label={IMPORTANT_NAME} className={cn(ROW, "gap-1.5")}>
			{rows(first)}
			{total > 0 ? (
				<li className="flex shrink-0 items-center">
					{setUnfolded ? (
						<Button
							type="button"
							variant="ghost"
							size="xs"
							aria-expanded={isUnfolded}
							onClick={() => setUnfolded(!isUnfolded)}
						>
							<ChevronRight
								aria-hidden
								className={cn(isUnfolded && "rotate-90")}
							/>
							{foldText}
						</Button>
					) : (
						<span className="px-2 text-muted-foreground">{foldText}</span>
					)}
				</li>
			) : null}
			{isUnfolded ? rows(reachable) : null}
		</ol>
	);
}

/** What the PR changes and no flow shows, below its reason. */
export function LeftOutFlows({ flows }: { flows: readonly LeftOutFlow[] }) {
	const reasons = [...new Set(flows.map(({ reason }) => reason))];
	return reasons.map((reason) => (
		<div key={reason} className="text-left">
			<p className="font-medium">{LEFT_OUT_WORDS[reason]}:</p>
			<ul className="list-disc pl-4">
				{flows
					.filter((flow) => flow.reason === reason)
					.map(({ name }, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: Two flows can have one name, and the list never changes.
						<li key={index}>{name}</li>
					))}
			</ul>
		</div>
	));
}

const LEFT_OUT_WORDS: Record<LeftOutFlow["reason"], string> = {
	gaps: "Too many links were not found",
	"one-step": "One step has all of it",
	same: "Another flow has the same stops",
	failed: "The AI gave no answer",
	limit: "There is no room for one more flow",
	"not-found": "The AI could not say which flow shows it",
};

type Arrow = Pick<StopView, "way"> & {
	arrival: NonNullable<StopView["arrival"]>;
};

const ARROW_WORDS: Record<Arrow["arrival"], string> = {
	call: "A call in the code",
	return: "The return from a call in the code",
	ai: "Joined by the AI",
	none: "Nothing in the code was found that leads to the next step",
};

/** A return goes against the call, so the arrow must not look like one. */
const ARROW_LABELS: Partial<Record<Arrow["arrival"], string>> = {
	return: "returns",
	none: "no link",
};

function FlowArrow({ arrival, way }: Arrow) {
	const words =
		arrival === "ai" && way
			? `${ARROW_WORDS.ai}, from ${way.path.split("/").at(-1)}:${way.line}`
			: ARROW_WORDS[arrival];
	return (
		<WithHint hint={words}>
			<span
				role="img"
				aria-label={words}
				className={cn(
					"relative flex shrink-0 items-center text-muted-foreground",
					ARROW_LABELS[arrival] ? "w-12" : "w-5",
				)}
			>
				{ARROW_LABELS[arrival] ? (
					<span className="absolute inset-x-0 bottom-1/2 pb-1 text-center text-[10px] leading-none">
						{ARROW_LABELS[arrival]}
					</span>
				) : null}
				<span
					className={cn(
						"flex-1 border-t",
						arrival === "call" || arrival === "return"
							? "border-foreground/70"
							: "border-foreground/50 border-dotted",
					)}
				/>
				<ChevronRight className="-ml-1.5 size-3 shrink-0" />
			</span>
		</WithHint>
	);
}
