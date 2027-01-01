import { cn } from "cn";
import { EARLY } from "../../../analytics/dashboard/comparison";
import { MARK_SIZE, Mark, type MarkId } from "./parts";
import { type Bin, binsOf, type Scale } from "./scale";

/** How some values are spread: a dot for each one, and bars when there are many. */

export interface SpreadValue {
	id: string;
	value: number;
	tip: string;
	isHollow?: boolean;
}

const LEAST_HEIGHT = 28;
const MOST_HEIGHT = 76;
const DOT_BINS = 44;
const BAR_BINS = 22;
/** A dot at the end of the axis is not cut. */
const SIDES = "px-1.5";

export function Spread({
	group,
	values,
	scale,
	middle,
	label,
	format,
	what = "PR",
}: {
	group: MarkId;
	values: readonly SpreadValue[];
	scale: Scale;
	/** The median. Null when there are too few values. */
	middle: number | null;
	/** What a screen reader says. */
	label: string;
	format: (value: number) => string;
	what?: string;
}) {
	const shareOf = ({ value }: SpreadValue) => scale.shareOf(value);
	const hasDots = values.length < EARLY;
	const stacks = hasDots ? binsOf(values, shareOf, DOT_BINS) : [];
	// A stack needs room, so that its dots can be counted.
	const height = Math.min(
		Math.max(
			LEAST_HEIGHT,
			...stacks.map(({ values: own }) => (own.length + 1) * MARK_SIZE),
		),
		MOST_HEIGHT,
	);
	const median =
		middle === null ? null : (
			<line
				x1={`${scale.shareOf(middle) * 100}%`}
				x2={`${scale.shareOf(middle) * 100}%`}
				y1={-1}
				y2={height + 1}
				strokeWidth={2.5}
				className="stroke-foreground"
				data-tip={`Median: ${format(middle)}`}
			/>
		);
	return (
		<div className={SIDES}>
			<svg
				role="img"
				aria-label={label}
				width="100%"
				height={height}
				className="block overflow-visible"
			>
				{scale.ticks.map(({ value }) => (
					<line
						key={value}
						x1={`${scale.shareOf(value) * 100}%`}
						x2={`${scale.shareOf(value) * 100}%`}
						y1={0}
						y2={height}
						className="stroke-border"
					/>
				))}
				{/* Below the dots, and above the bars. */}
				{hasDots ? (
					<>
						{median}
						<Dots
							group={group}
							stacks={stacks}
							shareOf={shareOf}
							height={height}
						/>
					</>
				) : (
					<>
						<Bars
							group={group}
							values={values}
							shareOf={shareOf}
							format={format}
							what={what}
						/>
						{median}
					</>
				)}
			</svg>
		</div>
	);
}

function Dots({
	group,
	stacks,
	shareOf,
	height,
}: {
	group: MarkId;
	stacks: readonly Bin<SpreadValue>[];
	shareOf: (value: SpreadValue) => number;
	height: number;
}) {
	return stacks.flatMap(({ values: own }) => {
		const step = Math.min(
			MARK_SIZE,
			(height - MARK_SIZE) / Math.max(own.length - 1, 1),
		);
		const top = height / 2 - (step * (own.length - 1)) / 2;
		return own.map((value, index) => (
			<Mark
				key={value.id}
				group={group}
				at={{
					// Alone, a dot is at its exact place.
					x: shareOf(own[0] ?? value),
					y: top + index * step,
				}}
				isHollow={value.isHollow}
				tip={value.tip}
			/>
		));
	});
}

const FILLS: Record<MarkId, string> = {
	none: "fill-muted-foreground",
	layers: "fill-mode-layers",
	files: "fill-mode-files",
	flows: "fill-mode-flows",
	grouped: "fill-mode-grouped",
	mixed: "fill-mode-mixed",
};

function Bars({
	group,
	values,
	shareOf,
	format,
	what,
}: {
	group: MarkId;
	values: readonly SpreadValue[];
	shareOf: (value: SpreadValue) => number;
	format: (value: number) => string;
	what: string;
}) {
	const bins = binsOf(values, shareOf, BAR_BINS);
	const most = Math.max(...bins.map(({ values: own }) => own.length));
	return bins.map(({ share, values: own }) => {
		const height = Math.max((own.length / most) * (LEAST_HEIGHT - 2), 2);
		const sorted = own.map(({ value }) => value).toSorted((a, b) => a - b);
		const [low, high] = [format(sorted[0] ?? 0), format(sorted.at(-1) ?? 0)];
		return (
			<rect
				key={share}
				x={`${(share - 0.45 / BAR_BINS) * 100}%`}
				width={`${(0.9 / BAR_BINS) * 100}%`}
				y={LEAST_HEIGHT - height}
				height={height}
				className={FILLS[group]}
				data-tip={`${own.length} ${what}${own.length === 1 ? "" : "s"}: ${low === high ? low : `${low} to ${high}`}`}
			/>
		);
	});
}

export function Axis({
	scale,
	className,
	note,
}: {
	scale: Scale;
	className?: string;
	note?: string;
}) {
	return (
		<div aria-hidden className={cn(SIDES, className)}>
			<div className="relative h-4 text-[11px] text-muted-foreground tabular-nums">
				{scale.ticks.map(({ value, label }) => (
					<span
						key={value}
						className="absolute -translate-x-1/2 whitespace-nowrap"
						style={{ left: `${scale.shareOf(value) * 100}%` }}
					>
						{label}
					</span>
				))}
			</div>
			{note ? (
				<p className="mt-1 text-[11px] text-muted-foreground">{note}</p>
			) : null}
		</div>
	);
}
