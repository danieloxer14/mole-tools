import { cn } from "cn";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { LeftOutFlow } from "../../flows/schema";
import { ProgressBar } from "../components/ProgressBar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useFlowsContext } from "./context";
import { FlowPath, FlowPicker, useFollow } from "./FlowPath";
import {
	haveNoFlow,
	IMPORTANT_NAME,
	ImportantSteps,
	LeftOutFlows,
	onlyInCode,
	type ScoreState,
	StopList,
} from "./FlowTabs";
import { flowLetter } from "./groups";
import { type FlowView, viewedCount } from "./model";
import { WithHint } from "./parts";
import { pathColumns } from "./path-layout";
import { findFlow } from "./place";
import type { ImportantView } from "./use-place";

const IMPORTANT = "important";
/** The last build whose menu the user opened. */
const OPENED_KEY = "flows-menu";

interface RowProps {
	buildId: string;
	leftOutFlows: readonly LeftOutFlow[];
	important: ImportantView;
	scores: ScoreState;
	/** More flows can come, so nobody knows yet what no flow has. */
	isBuilding: boolean;
}

/** One row: the menu with all flows, the path of the open one, and the progress. */
export function FlowsRow(props: RowProps) {
	const { model, place, showsGraph } = useFlowsContext();
	const { at } = place.now;
	const found = at.tab === "flow" ? findFlow(model.flows, at.flowId) : null;
	return (
		<section
			aria-label="Flows and steps"
			className="flex shrink-0 items-start gap-3 border-b px-3"
		>
			<div
				className={cn(
					"flex shrink-0 py-1",
					showsGraph ? "min-w-0 flex-1 items-start gap-4" : "w-44 flex-col",
				)}
			>
				<FlowsMenu {...props} found={found} />
				{found?.tab.members ? (
					<FlowPicker
						group={found.tab}
						members={found.tab.members}
						flow={found.flow}
						isWide={showsGraph}
					/>
				) : null}
			</div>
			{showsGraph ? null : (
				<div className="min-w-0 flex-1">
					{at.tab === "important" ? (
						<ImportantSteps important={props.important} current={at.stepId} />
					) : found?.tab.members ? (
						<FlowPath key={found.tab.id} {...found} at={at} isSmall />
					) : found ? (
						<StopList key={found.flow.id} flow={found.flow} current={at.stop} />
					) : null}
				</div>
			)}
			<Progress found={found} isReady={props.scores === "ready"} />
		</section>
	);
}

interface Found {
	tab: FlowView;
	flow: FlowView;
}

function FlowsMenu({
	buildId,
	leftOutFlows,
	important,
	scores,
	isBuilding,
	found,
}: RowProps & { found: Found | null }) {
	const { model, move, host } = useFlowsContext();
	const follow = useFollow();
	const aboutCode = useId();
	const listed = [...important.first, ...important.reachable];
	const name = found?.tab.name ?? IMPORTANT_NAME;
	const leftOut =
		leftOutFlows.length > 0 ? haveNoFlow(leftOutFlows.length) : null;
	const [wasOpened, setWasOpened] = useState(
		() => sessionStorage.getItem(OPENED_KEY) === buildId,
	);
	// Before the end of the build, the list in the menu is not complete.
	const news = wasOpened || isBuilding ? null : leftOut;
	const onOpenChange = (isOpen: boolean) => {
		if (!isOpen || isBuilding) return;
		sessionStorage.setItem(OPENED_KEY, buildId);
		setWasOpened(true);
	};
	const isWaiting = scores === "waiting" || scores === "failed";
	const open = (id: string) => {
		if (id === IMPORTANT)
			return move({ type: "openTab", tab: { tab: "important" } });
		const next = findFlow(model.flows, id);
		// In the open group, the user stays at the same step.
		if (next && next.tab === found?.tab) follow(next.flow);
		else move({ type: "openTab", tab: { tab: "flow", flowId: id } });
	};
	return (
		<DropdownMenu onOpenChange={onOpenChange}>
			<WithHint hint={[name, news].filter(Boolean).join(". ")}>
				<DropdownMenuTrigger
					aria-label={["Flows", name, news].filter(Boolean).join(", ")}
					className="flex h-7 w-44 shrink-0 items-center gap-1.5 rounded-4xl border px-2.5 text-left text-xs font-medium outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/40 data-popup-open:bg-muted"
				>
					<span className="min-w-0 flex-1 truncate">{name}</span>
					{news ? (
						<TriangleAlert
							aria-hidden
							className="size-3 shrink-0 text-muted-foreground"
						/>
					) : null}
					<ChevronDown aria-hidden className="size-3.5 shrink-0" />
				</DropdownMenuTrigger>
			</WithHint>
			<DropdownMenuContent className="w-auto max-w-[min(30rem,90vw)] min-w-80 rounded-xl">
				<DropdownMenuRadioGroup
					value={found?.flow.id ?? IMPORTANT}
					onValueChange={open}
				>
					{model.flows.map((tab) => (
						<DropdownMenuGroup key={tab.id}>
							<Choice
								id={tab.id}
								stepIds={tab.stepIds}
								note={tab.members ? `${tab.members.length} flows` : undefined}
							>
								{tab.name}
							</Choice>
							{tab.members?.map((flow) => (
								<Choice
									key={flow.id}
									id={flow.id}
									stepIds={flow.stepIds}
									isInGroup
								>
									<span className="font-semibold">
										{flowLetter(tab.members ?? [], flow)}
									</span>{" "}
									{flow.name}
								</Choice>
							))}
						</DropdownMenuGroup>
					))}
					{listed.length > 0 ? (
						<Choice id={IMPORTANT} stepIds={listed}>
							{IMPORTANT_NAME}
						</Choice>
					) : null}
				</DropdownMenuRadioGroup>
				{isWaiting && !isBuilding ? (
					<DropdownMenuItem
						className="rounded-md py-1 text-xs"
						disabled={scores === "waiting" || !host.importance.canRetry}
						onClick={host.importance.retry}
					>
						{IMPORTANT_NAME}:{" "}
						{scores === "waiting"
							? "waiting for the scores"
							: "the scores failed. Retry"}
					</DropdownMenuItem>
				) : null}
				{(important.others > 0 && !isBuilding) || leftOut ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuGroup>
							<DropdownMenuLabel className="px-3 py-1 font-medium text-foreground">
								Not in these flows
							</DropdownMenuLabel>
							{/* These are not choices. The item below reads them to a screen reader. */}
							<div
								id={aboutCode}
								className="space-y-1 px-3 pb-1 text-xs text-muted-foreground"
							>
								{important.others > 0 && !isBuilding ? (
									<p>{onlyInCode(important.others, scores)}.</p>
								) : null}
								{leftOut ? (
									<>
										<p>{leftOut}.</p>
										<LeftOutFlows flows={leftOutFlows} />
									</>
								) : null}
							</div>
							<DropdownMenuItem
								aria-describedby={aboutCode}
								className="rounded-md py-1 text-xs"
								onClick={() => host.onOpenCode()}
							>
								Open Code
							</DropdownMenuItem>
						</DropdownMenuGroup>
					</>
				) : null}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** One flow or group in the menu, with what is left of it. */
function Choice({
	id,
	stepIds,
	note,
	isInGroup,
	children,
}: {
	id: string;
	stepIds: readonly string[];
	note?: string;
	isInGroup?: boolean;
	children: React.ReactNode;
}) {
	const { status } = useFlowsContext();
	const { viewed, total } = viewedCount(stepIds, status);
	return (
		<DropdownMenuRadioItem
			value={id}
			closeOnClick
			className={cn("rounded-md py-1 text-xs", isInGroup && "pl-7 font-normal")}
		>
			<span className="min-w-0 flex-1">
				{children}
				{note ? (
					<span className="ml-2 font-normal text-muted-foreground">{note}</span>
				) : null}
			</span>
			<span className="font-normal whitespace-nowrap text-muted-foreground tabular-nums">
				{viewed === total ? "All viewed" : `${total - viewed} of ${total} left`}
			</span>
		</DropdownMenuRadioItem>
	);
}

/** Only a bar. Its tooltip and its name have the numbers. */
function Progress({
	found,
	isReady,
}: {
	found: Found | null;
	/** The scores decide what is in the list of important changes. */
	isReady: boolean;
}) {
	const { place, placeContent, status } = useFlowsContext();
	const { at } = place.now;
	const columns = useMemo(
		() => (found?.flow.members ? pathColumns(found.flow) : null),
		[found?.flow],
	);
	if (at.tab === "important" && !isReady) return null;
	const { viewed, total } = viewedCount(
		found?.flow.stepIds ?? placeContent.important,
		status,
	);
	const left = total - viewed;
	const text = [
		at.tab === "important"
			? `Change ${placeContent.important.indexOf(at.stepId) + 1} of ${total}.`
			: columns
				? `Step ${at.stop + 1} of ${total}, in column ${columns.findIndex((ids) => ids.includes(found?.flow.stops[at.stop]?.stepId ?? "")) + 1} of ${columns.length}.`
				: `Stop ${at.stop + 1} of ${found?.flow.stops.length}.`,
		left === 0
			? "All viewed."
			: `${left} of ${total} ${at.tab === "important" ? "changes" : "steps"} left in this ${at.tab === "important" ? "list" : columns ? "group" : "flow"}.`,
	].join(" ");
	return (
		<WithHint hint={text}>
			<ProgressBar
				// The keyboard opens the tooltip from here.
				tabIndex={0}
				label={text}
				value={viewed}
				max={total}
				className="relative mt-4 w-16 shrink-0 overflow-visible outline-none before:absolute before:-inset-2 focus-visible:ring-2 focus-visible:ring-ring"
			/>
		</WithHint>
	);
}
