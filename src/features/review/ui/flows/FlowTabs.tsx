import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef } from "react";
import type { LeftOutFlow } from "../../flows/schema";
import { ProgressBar } from "../components/ProgressBar";
import {
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "../components/ui/tabs";
import { useFlowsContext } from "./context";
import { type FlowView, type StopView, viewedCount } from "./model";
import { ImportanceEdge, StepName, ViewedMark, WithHint } from "./parts";
import { isSideTrip } from "./place";

const TAB = "h-7 px-2.5 text-xs @min-[72rem]:px-3 @min-[72rem]:text-sm";

/** One tab for each flow. The row below has the stops of the open one. */
export function FlowTabs({
	leftOutFlows,
}: {
	leftOutFlows: readonly LeftOutFlow[];
}) {
	const { model, status, place, move } = useFlowsContext();
	const { at } = place.now;
	const open =
		at.tab === "flow" && model.flows.find(({ id }) => id === at.flowId);
	if (!open) return null;
	const { viewed, total } = viewedCount(open.stepIds, status);
	return (
		<Tabs
			value={open.id}
			onValueChange={(flowId: string) =>
				move({ type: "openTab", tab: { tab: "flow", flowId } })
			}
			className="shrink-0 gap-0"
		>
			<div className="flex items-center gap-4 border-b px-3 py-1">
				<TabsList
					aria-label="Flows"
					className="min-w-0 justify-start overflow-x-auto p-0.5 [scrollbar-width:none]"
				>
					{model.flows.map((flow) => {
						const count = viewedCount(flow.stepIds, status);
						return (
							<WithHint
								key={flow.id}
								hint={`${flow.stops.length} stops. ${count.viewed} of ${count.total} steps viewed.`}
							>
								<TabsTrigger value={flow.id} className={cn(TAB, "gap-1.5")}>
									{flow.name}
									{count.viewed === count.total ? <ViewedMark /> : null}
								</TabsTrigger>
							</WithHint>
						);
					})}
				</TabsList>
				{leftOutFlows.length > 0 ? (
					<WithHint
						hint={
							<>
								<LeftOutFlows flows={leftOutFlows} />
								<p>Read their code in the Code tab.</p>
							</>
						}
					>
						<button
							type="button"
							className="shrink-0 rounded text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
						>
							{leftOutFlows.length === 1
								? "1 flow was left out"
								: `${leftOutFlows.length} flows were left out`}
						</button>
					</WithHint>
				) : null}
				<div className="ml-auto flex shrink-0 items-center gap-3 text-xs tabular-nums">
					<span>
						Stop {at.stop + 1} of {open.stops.length}
					</span>
					<ProgressBar
						className="w-20"
						label="Steps of this flow viewed"
						value={viewed}
						max={total}
					/>
					<WithHint hint="Each step of this flow counts once. Its tests, and steps outside the flow, are not in the number.">
						<span>
							{viewed === total
								? "All steps of this flow viewed"
								: `${total - viewed} of ${total} steps left in this flow`}
						</span>
					</WithHint>
				</div>
			</div>
			<TabsContent value={open.id} tabIndex={-1} className="border-b">
				<StopList key={open.id} flow={open} current={at.stop} />
			</TabsContent>
		</Tabs>
	);
}

function StopList({ flow, current }: { flow: FlowView; current: number }) {
	const { model, status, place, placeContent, move } = useFlowsContext();
	const isAway = isSideTrip(place, placeContent);
	const currentStop = useRef<HTMLButtonElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: A new stop must come into view.
	useEffect(() => {
		const button = currentStop.current;
		const list = button?.closest("ol");
		if (!button || !list) return;
		// Not `scrollIntoView`: it also scrolls the app around this list.
		const box = button.getBoundingClientRect();
		const listBox = list.getBoundingClientRect();
		list.scrollLeft +=
			box.left - listBox.left - (listBox.width - box.width) / 2;
	}, [current]);
	return (
		<ol
			aria-label={`Stops of ${flow.name}`}
			className="flex items-stretch gap-0.5 overflow-x-auto px-3 py-1.5 text-xs [scrollbar-width:none]"
		>
			{flow.stops.map(({ stepId, note, arrival, way }, stop) => {
				const step = model.byId.get(stepId);
				if (!step) return null;
				const isCurrent = stop === current;
				const { importance, viewed } = status.get(stepId) ?? {};
				return (
					<li
						// biome-ignore lint/suspicious/noArrayIndexKey: A step can be in a flow twice, and the stops never move.
						key={stop}
						className="flex min-w-48 flex-1 items-center gap-0.5"
					>
						{arrival ? <FlowArrow arrival={arrival} way={way} /> : null}
						<WithHint hint={<StepName step={step} />}>
							<button
								ref={isCurrent ? currentStop : undefined}
								type="button"
								aria-current={isCurrent ? "step" : undefined}
								className={cn(
									"relative flex h-full min-w-0 flex-1 items-center gap-1 overflow-hidden rounded-md border py-1 pr-2 pl-3 text-left leading-tight outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/40",
									isCurrent && "border-primary ring-1 ring-primary",
									isCurrent && !isAway && "bg-accent font-medium",
									isCurrent && isAway && "border-dashed ring-0",
								)}
								onClick={() =>
									move({
										type: "goToStop",
										at: { tab: "flow", flowId: flow.id, stop },
									})
								}
							>
								{importance ? (
									<ImportanceEdge score={importance.score} />
								) : null}
								<span className="line-clamp-2 flex-1">
									<span className="font-normal text-muted-foreground tabular-nums">
										{step.label}
									</span>{" "}
									{note}
								</span>
								{viewed ? <ViewedMark /> : null}
							</button>
						</WithHint>
					</li>
				);
			})}
		</ol>
	);
}

/** The name of each flow that the reviewer cannot open, with the reason. */
export function LeftOutFlows({ flows }: { flows: readonly LeftOutFlow[] }) {
	return flows.map(({ name, reason }, index) => (
		// biome-ignore lint/suspicious/noArrayIndexKey: Two flows can have one name, and the list never changes.
		<p key={index}>
			{name}: {LEFT_OUT_WORDS[reason]}
		</p>
	));
}

const LEFT_OUT_WORDS: Record<LeftOutFlow["reason"], string> = {
	gaps: "too many links were not found",
	"one-step": "one step has all of it",
	same: "another flow has the same stops",
	failed: "the AI gave no answer",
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
