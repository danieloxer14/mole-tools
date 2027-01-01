import { useMemo } from "react";
import {
	type Choices,
	FEW,
	hasMedian,
	ITEM_SIZES,
	type ItemGroup,
	type ItemPoint,
	itemsByMode,
	perLine,
} from "../../../analytics/dashboard/comparison";
import type { CodeMode, Review } from "../../../analytics/dashboard/model";
import { median } from "../../../analytics/dashboard/stats";
import { count, formatNumber, formatPerLine, formatTime } from "./format";
import { Card, GroupName, MARK_SIZE, Mark, Nothing } from "./parts";
import { Axis } from "./Spread";
import { factorScale, PLAIN_STEPS, type Scale, TIME_STEPS } from "./scale";

/**
 * The time until a file or a step is done, against its size. A smaller diff is faster in
 * each mode, so the table below compares only items of the same size.
 */

const HEIGHT = 260;
/** Marks nearer than this are one mark, so that thousands of files can be drawn. */
const CELLS = { across: 90, up: HEIGHT / (MARK_SIZE / 2) };
const DASHES: Record<CodeMode, string | undefined> = {
	layers: undefined,
	files: "2 3",
	flows: "7 4",
	grouped: "12 3 2 3",
};
/** What the user marks in this mode. */
const UNITS: Record<CodeMode, string> = {
	layers: "file",
	files: "file",
	flows: "step",
	grouped: "step",
};
const DASH_NAMES: Record<CodeMode, string> = {
	layers: "solid",
	files: "dotted",
	flows: "dashed",
	grouped: "dash and dot",
};
const LINES: Record<CodeMode, string> = {
	layers: "stroke-mode-layers",
	files: "stroke-mode-files",
	flows: "stroke-mode-flows",
	grouped: "stroke-mode-grouped",
};

export function ItemChart({
	reviews,
	isFilesApart,
	isFlowsTogether,
	note,
}: Pick<Choices, "isFilesApart" | "isFlowsTogether"> & {
	reviews: readonly Review[];
	note?: string;
}) {
	const modes = useMemo(
		() => itemsByMode(reviews, { isFilesApart, isFlowsTogether }),
		[reviews, isFilesApart, isFlowsTogether],
	);
	const all = modes.flatMap(({ items }) => items);
	return (
		<Card
			title="Time until a file or a step is done, by its size"
			info="Active time on the code until you marked it as Viewed. Files are marked in Code, and steps in Flows. Files and steps that you marked without opening them are not in it."
		>
			{all.length === 0 ? (
				<Nothing>No file or step was opened and then marked as Viewed</Nothing>
			) : (
				<>
					{note ? <p className="text-xs text-pretty">{note}</p> : null}
					<div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
						<Plot modes={modes} all={all} />
						<SameSize modes={modes} />
					</div>
				</>
			)}
		</Card>
	);
}

type Modes = readonly ItemGroup[];

const inSize = (
	items: readonly ItemPoint[],
	{ min, max }: (typeof ITEM_SIZES)[number],
) => items.filter(({ lines }) => lines >= min && lines <= max);

function Plot({ modes, all }: { modes: Modes; all: readonly ItemPoint[] }) {
	const across = factorScale(
		all.map(({ lines }) => lines),
		PLAIN_STEPS,
		formatNumber,
	);
	const up = factorScale(
		all.map(({ ms }) => ms),
		TIME_STEPS,
		formatTime,
	);
	const hasLines = modes.some(({ items }) =>
		ITEM_SIZES.some((size) => hasMedian(inSize(items, size))),
	);
	const yOf = (ms: number) => HEIGHT - up.shareOf(ms) * HEIGHT;
	return (
		<div className="text-xs">
			<p className="mb-2 flex flex-wrap gap-x-4 gap-y-1">
				{modes.map(({ id, label, items }) => (
					<GroupName
						key={id}
						id={id}
						label={label}
						note={`${count(items.length, UNITS[id])} in ${count(new Set(items.map(({ review }) => review.id)).size, "PR")}`}
					/>
				))}
			</p>
			<div className="grid grid-cols-[3.5rem_minmax(0,1fr)]">
				<div
					aria-hidden
					className="relative text-[11px] text-muted-foreground tabular-nums"
				>
					{up.ticks.map(({ value, label }) => (
						<span
							key={value}
							className="absolute right-1 -translate-y-1/2 whitespace-nowrap"
							style={{ top: yOf(value) }}
						>
							{label}
						</span>
					))}
				</div>
				<div className="px-1.5">
					<svg
						role="img"
						aria-label="Time against size of each file and step. The table beside it has the medians."
						width="100%"
						height={HEIGHT}
						className="block overflow-visible"
					>
						{up.ticks.map(({ value }) => (
							<line
								key={value}
								x1="0%"
								x2="100%"
								y1={yOf(value)}
								y2={yOf(value)}
								className="stroke-border"
							/>
						))}
						{modes.map((mode) => (
							<Marks key={mode.id} {...mode} across={across} yOf={yOf} />
						))}
						{modes.map(({ id, items }) =>
							ITEM_SIZES.map((size) => {
								const own = inSize(items, size);
								const middle = median(own.map(({ ms }) => ms));
								if (middle === null || !hasMedian(own)) return null;
								return (
									<line
										key={`${id} ${size.label}`}
										x1={`${across.shareOf(size.min) * 100}%`}
										x2={`${across.shareOf(size.max) * 100}%`}
										y1={yOf(middle)}
										y2={yOf(middle)}
										strokeWidth={3}
										strokeDasharray={DASHES[id]}
										className={LINES[id]}
									/>
								);
							}),
						)}
					</svg>
				</div>
				<Axis
					scale={across}
					className="col-start-2 pt-1"
					note={[
						"Each mark is one file or step, and across are its changed lines.",
						hasLines
							? `Lines show medians: ${modes
									.map(({ id, label }) => `${DASH_NAMES[id]} for ${label}`)
									.join(", ")}.`
							: "",
					].join(" ")}
				/>
			</div>
		</div>
	);
}

function Marks({
	id,
	items,
	across,
	yOf,
}: {
	id: CodeMode;
	items: readonly ItemPoint[];
	across: Scale;
	yOf: (ms: number) => number;
}) {
	const cells = Map.groupBy(items, ({ lines, ms }) =>
		[
			Math.round(across.shareOf(lines) * CELLS.across),
			Math.round((yOf(ms) / HEIGHT) * CELLS.up),
		].join(),
	);
	return (
		<g opacity={0.8}>
			{[...cells].map(([key, [first, ...others]]) =>
				first ? (
					<Mark
						key={key}
						group={id}
						at={{ x: across.shareOf(first.lines), y: yOf(first.ms) }}
						tip={[
							first.name,
							`${count(first.lines, "line")}, ${formatTime(first.ms)}`,
							others.length > 0 ? `and ${others.length} more here` : "",
						]
							.filter(Boolean)
							.join("\n")}
					/>
				) : null,
			)}
		</g>
	);
}

function SameSize({ modes }: { modes: Modes }) {
	return (
		<div>
			<h4 className="text-xs font-medium">At the same size</h4>
			<p className="text-xs text-pretty text-muted-foreground">
				Median time, and median time for each line. It needs files or steps of{" "}
				{FEW} PRs. The time to find the next one is not in it.
			</p>
			<table className="mt-2 w-full border-collapse text-left text-xs tabular-nums">
				<thead>
					<tr className="border-b">
						<th scope="col" className="py-1.5 pr-2 font-medium">
							Size
						</th>
						{modes.map(({ id, label }) => (
							<th key={id} scope="col" className="py-1.5 pr-2 font-medium">
								<GroupName id={id} label={label} />
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{ITEM_SIZES.map((size) => (
						<tr key={size.label} className="border-b last:border-b-0">
							<th
								scope="row"
								className="py-1.5 pr-2 font-normal text-muted-foreground"
							>
								{size.label}
							</th>
							{modes.map(({ id, items }) => {
								const own = inSize(items, size);
								const time = median(own.map(({ ms }) => ms));
								const line = median(
									own.flatMap(({ ms, lines }) => perLine(ms, lines) ?? []),
								);
								return (
									<td key={id} className="py-1.5 pr-2">
										{time === null || line === null
											? "–"
											: hasMedian(own)
												? `${formatTime(time)} · ${formatPerLine(line)} a line`
												: "too few PRs"}
										<span className="block text-muted-foreground">
											{count(own.length, UNITS[id])}
										</span>
									</td>
								);
							})}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
