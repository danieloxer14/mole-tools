import { cn } from "cn";
import { ArrowDown, ArrowUp, CornerUpLeft } from "lucide-react";
import {
	type RefObject,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ImportanceTooltip } from "../components/ImportanceCircle";
import { Button } from "../components/ui/button";
import { ViewedCheckbox } from "../components/ViewedCheckbox";
import { CodeLines } from "./CodeLines";
import { useFlowsContext } from "./context";
import {
	type LinkedLine,
	type LinkedStep,
	placeKey,
	type StepView,
} from "./model";
import {
	fileName,
	ImportanceEdge,
	LINK_GLOW,
	StepName,
	stepBorder,
	WithHint,
} from "./parts";
import {
	glowing,
	isGlowing,
	isOnCard,
	type Source,
	usePointing,
	usePointingStore,
} from "./pointing";
import { cardCode } from "./step-code";

const SHOWN = 5;
const SCROLL_DELAY_MS = 200;
/** A card with less than this in sight counts as out of sight. */
const CARD_EDGE = 24;
/** So that the glow of a card is in sight too. */
const CARD_MARGIN = 8;
const OUT_OF_SIGHT =
	"pointer-events-none absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border bg-popover px-2 py-0.5 text-xs text-popover-foreground shadow-md";

type Side = LinkedLine["direction"];

/** One side of the open step: a card for each linked step. */
export function LinkedSteps({
	step,
	side,
	className,
}: {
	step: StepView;
	/** `from`: who needs the step. `to`: what it needs. */
	side: Side;
	className?: string;
}) {
	const [showAll, setShowAll] = useState(false);
	const column = useRef<HTMLElement>(null);
	const isCallers = side === "from";
	const linked = isCallers ? step.callers : step.needs;
	const first = linked
		.filter(({ betweenTests }) => !betweenTests)
		.slice(0, SHOWN);
	const others = linked.filter((each) => !first.includes(each));
	const title = isCallers ? "Who needs this" : "What it needs";
	return (
		<div className={cn("relative flex min-h-0 min-w-0 flex-col", className)}>
			<section
				ref={column}
				aria-label={title}
				className="min-h-0 space-y-2 overflow-y-auto p-2 motion-safe:scroll-smooth"
			>
				<h3 className="px-1 text-xs font-medium text-muted-foreground">
					{title}
					{linked.length > 0 ? ` (${linked.length})` : ""}
				</h3>
				{linked.length === 0 ? (
					<p className="px-1 text-xs text-muted-foreground">
						{isCallers
							? "No other step uses this code."
							: "It needs no other step."}
					</p>
				) : (
					<ul className="space-y-2">
						{(showAll ? linked : first).map((each) => (
							<li key={each.stepId}>
								<StepCard linked={each} side={side} from={step} />
							</li>
						))}
					</ul>
				)}
				{others.length > 0 ? (
					<Button
						type="button"
						variant="ghost"
						size="xs"
						aria-expanded={showAll}
						onClick={() => setShowAll(!showAll)}
					>
						{showAll
							? "Show fewer"
							: others.every(({ betweenTests }) => betweenTests)
								? `${others.length} ${others.length === 1 ? "link" : "links"} to other tests`
								: `${others.length} more`}
					</Button>
				) : null}
				{isCallers ? <OutsideUses step={step} /> : null}
			</section>
			<GlowInColumn
				linked={linked}
				column={column}
				onShowAll={() => setShowAll(true)}
			/>
		</div>
	);
}

/**
 * Brings the first card that glows into sight. It also says when there are more of them
 * above or below.
 */
function GlowInColumn({
	linked,
	column,
	onShowAll,
}: {
	linked: readonly LinkedStep[];
	column: RefObject<HTMLElement | null>;
	/** The card can be behind "3 more". */
	onShowAll: () => void;
}) {
	// Text, because an answer that is a new object always draws again.
	const ids = usePointing((state) => {
		const all = glowing(state);
		return linked
			.filter(({ stepId }) => all.includes(stepId))
			.map(({ stepId }) => stepId)
			.join(" ");
	});
	const [count, setCount] = useState({ above: 0, below: 0 });
	const cardOf = (id: string) =>
		column.current?.querySelector(`[data-card="${id}"]`);
	const latest = useRef({ cardOf, onShowAll });
	latest.current = { cardOf, onShowAll };
	useLayoutEffect(() => {
		const element = column.current;
		if (!element || ids === "") return;
		const measure = () => {
			const view = element.getBoundingClientRect();
			let above = 0;
			let below = 0;
			for (const id of ids.split(" ")) {
				const card = latest.current.cardOf(id)?.getBoundingClientRect();
				if (card && card.bottom <= view.top + CARD_EDGE) above++;
				// A card behind "3 more" comes after the others.
				else if (!card || card.top >= view.bottom - CARD_EDGE) below++;
			}
			setCount({ above, below });
		};
		measure();
		element.addEventListener("scroll", measure);
		return () => element.removeEventListener("scroll", measure);
	}, [ids, column]);
	useEffect(() => {
		if (ids === "") return;
		const first = () =>
			ids
				.split(" ")
				.map((id) => latest.current.cardOf(id))
				.find((card) => card != null);
		let frame = 0;
		// The pointer often only passes a line.
		const timer = setTimeout(() => {
			if (first()) return scrollToCard(column.current, first());
			latest.current.onShowAll();
			frame = requestAnimationFrame(() =>
				scrollToCard(column.current, first()),
			);
		}, SCROLL_DELAY_MS);
		return () => {
			clearTimeout(timer);
			cancelAnimationFrame(frame);
		};
	}, [ids, column]);
	if (ids === "") return null;
	return (
		<>
			{count.above > 0 ? (
				<span className={cn(OUT_OF_SIGHT, "top-1")}>
					<ArrowUp aria-hidden className="size-3" />
					{count.above} linked above
				</span>
			) : null}
			{count.below > 0 ? (
				<span className={cn(OUT_OF_SIGHT, "bottom-1")}>
					<ArrowDown aria-hidden className="size-3" />
					{count.below} linked below
				</span>
			) : null}
		</>
	);
}

/** Scrolls only the column, and only as far as the card needs. */
function scrollToCard(
	column: HTMLElement | null,
	card: Element | null | undefined,
): void {
	if (!column || !card) return;
	const view = column.getBoundingClientRect();
	const { top, bottom, height } = card.getBoundingClientRect();
	const above = top - view.top - CARD_MARGIN;
	const below = bottom - view.bottom + CARD_MARGIN;
	const isTall = height + 2 * CARD_MARGIN > view.height;
	// The style of the column decides if it moves smoothly.
	const by = above < 0 || isTall ? above : Math.max(below, 0);
	if (by !== 0) column.scrollBy({ top: by });
}

/** Unchanged code that uses the step. The user cannot review it, so it is short. */
function OutsideUses({ step }: { step: StepView }) {
	const [isOpen, setOpen] = useState(false);
	const count = step.outsideUses.length;
	if (count === 0) return null;
	return (
		<div className="px-1 text-xs text-muted-foreground">
			<button
				type="button"
				aria-expanded={isOpen}
				className="rounded text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
				onClick={() => setOpen(!isOpen)}
			>
				{step.callers.length > 0 ? "Also used" : "Used"} in {count} unchanged{" "}
				{count === 1 ? "place" : "places"}
			</button>
			{isOpen ? (
				<ul className="py-1 font-mono">
					{step.outsideUses.map((place) => (
						<li key={placeKey(place)}>
							<WithHint
								hint={<span className="break-all">{placeKey(place)}</span>}
							>
								<span className="break-all">
									{fileName(place.path)}:{place.line}
								</span>
							</WithHint>
						</li>
					))}
				</ul>
			) : null}
		</div>
	);
}

function StepCard({
	linked: { stepId, word, link },
	side,
	from,
}: {
	linked: LinkedStep;
	side: Side;
	from: StepView;
}) {
	const { model, status, place, move, setViewed, codeOf, pointer } =
		useFlowsContext();
	const store = usePointingStore();
	const hasGlow = usePointing((state) => isGlowing(state, stepId));
	const isActive = usePointing((state) => isOnCard(state, stepId));
	const source = useMemo((): Source => ({ kind: "card", stepId }), [stepId]);
	const card = useRef<HTMLDivElement>(null);
	/** True until the pointer leaves a card that came under it. */
	const cameUnderPointer = useRef(false);
	useLayoutEffect(() => {
		const { x, y } = pointer.current;
		const box = card.current?.getBoundingClientRect();
		cameUnderPointer.current =
			box !== undefined &&
			box.left <= x &&
			x <= box.right &&
			box.top <= y &&
			y <= box.bottom;
	}, [pointer]);
	const cameFromId = useId();
	const step = model.byId.get(stepId);
	const ends = useMemo(
		() =>
			from.links
				.filter((each) => each.stepId === stepId && each.direction === side)
				.flatMap(({ other }) => other ?? []),
		[from, stepId, side],
	);
	const { proof } = link;
	const proved = side === "from" ? proof.from : proof.to;
	const code = useMemo(
		() => step && cardCode(codeOf(step), [...ends, proved]),
		[step, codeOf, ends, proved],
	);
	if (!step) return null;
	const { viewed = false, importance = null } = status.get(stepId) ?? {};
	// The step that Back goes to.
	const isLast = place.trail.at(-1)?.stepId === stepId;
	const enter = (canOpen: boolean) => {
		if (card.current)
			store.send({ type: "enter", source, anchor: card.current, canOpen });
	};
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: The keyboard uses the button with the title. Its click comes up to here.
		// biome-ignore lint/a11y/noStaticElementInteractions: The same.
		<div
			ref={card}
			data-card={stepId}
			data-came-from={isLast || undefined}
			onPointerEnter={({ clientX, clientY }) => {
				// The card can also move under a pointer that is still.
				const { x, y } = pointer.current;
				if (clientX === x && clientY === y) cameUnderPointer.current = true;
				enter(!cameUnderPointer.current);
			}}
			onPointerLeave={() => {
				cameUnderPointer.current = false;
				store.send({ type: "leave" });
			}}
			onPointerDown={() => store.send({ type: "press" })}
			onFocus={({ target }) => enter(target.matches(":focus-visible"))}
			onBlur={() => store.send({ type: "leave" })}
			onClick={({ target }) => {
				if (target instanceof Element && target.closest("label")) return;
				move({ type: "open", stepId, line: ends[0] });
			}}
			className={cn(
				"relative isolate cursor-pointer overflow-hidden rounded-md border bg-card text-xs transition-colors hover:bg-muted",
				stepBorder(isLast, viewed),
				hasGlow && LINK_GLOW,
				"has-[[data-open-step]:focus-visible]:ring-[3px] has-[[data-open-step]:focus-visible]:ring-ring/40",
			)}
		>
			{importance ? (
				<ImportanceTooltip rating={importance}>
					{/* Wider than its colour, so that the pointer finds it. */}
					<button
						type="button"
						className="absolute inset-y-0 left-0 z-10 w-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
					>
						<ImportanceEdge score={importance.score} />
					</button>
				</ImportanceTooltip>
			) : null}
			<div className="space-y-0.5 pt-2 pr-2.5 pb-1.5 pl-3">
				<div className="flex items-center gap-1.5 text-muted-foreground">
					<span className="min-w-0 flex-1 truncate">
						{isLast ? (
							<span id={cameFromId}>
								<CornerUpLeft
									aria-hidden
									className="mr-1 inline size-3 align-[-1px]"
								/>
								Came from ·{" "}
							</span>
						) : null}
						{word}
						{step.isTest ? " (test)" : ""}
					</span>
					<WithHint
						hint={`Mark this ${step.isTest ? "test" : "step"} as viewed`}
					>
						<ViewedCheckbox
							name={`Viewed: ${step.label} ${step.step.title}`}
							viewed={viewed}
							onViewedChange={(next) => setViewed([stepId], next)}
						/>
					</WithHint>
				</div>
				<button
					type="button"
					data-open-step
					aria-describedby={isLast ? cameFromId : undefined}
					className="block w-full text-left text-sm leading-5 font-medium outline-none"
				>
					<StepName step={step} />
				</button>
			</div>
			{code ? (
				<div
					data-link-active={isActive || hasGlow || undefined}
					className="overflow-x-auto border-y bg-card [scrollbar-width:thin]"
				>
					<CodeLines {...code} ends={ends} />
				</div>
			) : null}
			<WithHint
				hint={
					<span className="break-all">
						{proof.name}: {placeKey(proof.from)}
					</span>
				}
			>
				<div className="truncate py-1.5 pr-2.5 pl-3 text-muted-foreground">
					In the code · line {proof.from.line} · {fileName(proof.from.path)}
				</div>
			</WithHint>
		</div>
	);
}
