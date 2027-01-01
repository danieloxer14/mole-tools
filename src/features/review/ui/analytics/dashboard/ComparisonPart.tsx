import { cn } from "cn";
import { Scale as ScaleIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { IMPORTANCE_LABELS } from "../../../../../shared/importance-labels";
import {
	adviceFor,
	approvalTime,
	BOTH_FLOWS_LABEL,
	bySize,
	CODE_LABEL,
	type ComparableSize,
	cautionFor,
	codeTime,
	comparableSizes,
	compare,
	differencesOf,
	doneOfScore,
	doneShare,
	FEW,
	GROUP_LABELS,
	type Group,
	importantShare,
	isShort,
	known,
	MEASURES,
	type Measure,
	type MeasureValue,
	measure,
	modeShares,
	ownShare,
	perLine,
	REPEATS,
	type SizeRow,
} from "../../../analytics/dashboard/comparison";
import { CODE_MODES, type Review } from "../../../analytics/dashboard/model";
import { median, SIZES, sizeOf } from "../../../analytics/dashboard/stats";
import {
	SegmentedToggleGroup,
	SegmentedToggleGroupItem,
} from "../../components/ui/toggle-group";
import { IMPORTANCE_BG_CLASS } from "../../importance";
import { shortId } from "./filter";
import {
	count,
	formatNumber,
	formatPercent,
	formatPerLine,
	formatTime,
} from "./format";
import { ItemChart } from "./ItemChart";
import { Card, GroupName, Nothing, Switch, Values } from "./parts";
import { Axis, Spread } from "./Spread";
import {
	evenScale,
	factorScale,
	PLAIN_STEPS,
	type Scale,
	TIME_STEPS,
} from "./scale";

/** Code beside the two views of Flows, for the reviews that ended in the range. */
export function ComparisonPart({ reviews }: { reviews: readonly Review[] }) {
	const [isFilesApart, setFilesApart] = useState(false);
	const [isFlowsTogether, setFlowsTogether] = useState(false);
	const [hidesOwn, setHidesOwn] = useState(false);
	const { groups, sides, unopened } = useMemo(
		() => compare(reviews, { isFilesApart, isFlowsTogether, hidesOwn }),
		[reviews, isFilesApart, isFlowsTogether, hidesOwn],
	);
	const advice = adviceFor(sides);
	const caution = cautionFor(sides);
	const hasBothFlows = (["flows", "grouped"] as const).every((mode) =>
		reviews.some(({ codeMs }) => codeMs[mode] > 0),
	);
	return (
		<div className="flex flex-col gap-4">
			<div className="grid gap-4 rounded-2xl border bg-card p-4 lg:grid-cols-2">
				<div>
					<h3 className="text-sm font-medium">{advice.title}</h3>
					<p className="mt-1 text-sm text-pretty text-muted-foreground">
						{advice.text}
					</p>
				</div>
				<div className="flex gap-2.5">
					<ScaleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
					<div>
						<h3 className="text-sm font-medium">
							This page cannot say which mode is better
						</h3>
						<p className="mt-1 text-sm text-pretty text-muted-foreground">
							You choose the mode of each PR. So a difference can come from the
							PRs, and not from the mode.
						</p>
					</div>
				</div>
			</div>
			{groups.length === 0 && unopened.length === 0 ? null : (
				<GroupsCard
					groups={groups}
					unopened={unopened}
					differences={differencesOf(sides)}
					note={
						hasBothFlows
							? `"Flows together" puts Flows and Grouped flows in one group, "${BOTH_FLOWS_LABEL}", so that the group has more PRs.`
							: ""
					}
					switches={
						<div className="flex flex-wrap gap-4">
							{hasBothFlows ? (
								<Switch
									label="Flows together"
									isOn={isFlowsTogether}
									onChange={setFlowsTogether}
								/>
							) : null}
							<Switch
								label="Files as its own group"
								isOn={isFilesApart}
								onChange={setFilesApart}
							/>
							<Switch
								label="Without my own PRs"
								isOn={hidesOwn}
								onChange={setHidesOwn}
							/>
						</div>
					}
				/>
			)}
			{groups.length > 0 ? (
				<>
					<div className="grid items-start gap-4 xl:grid-cols-2">
						<SizeChart
							title="Time to approval, by PR size"
							info="Active time from the first opened code to your first approval in this app, with chats and without waiting for the agent. PRs of your own, and PRs approved in the remote, are not in it."
							rows={bySize(groups, approvalTime)}
							kind="time"
							format={formatTime}
							none="No PR was approved in this app after you opened its code"
							missing={NO_APPROVAL_TIME}
							more={({ clockMs }) =>
								clockMs === null ? "" : `On the clock: ${formatTime(clockMs)}`
							}
						/>
						<SizeChart
							title="Time for each changed line, by PR size"
							info="The time to approval, divided by the changed lines of the PR. Large PRs often need less time for each line, so compare only inside one size."
							rows={bySize(groups, (review) =>
								perLine(approvalTime(review), review.lines),
							)}
							kind="per-line"
							format={formatPerLine}
							none="No PR was approved in this app after you opened its code"
							missing={NO_APPROVAL_TIME}
						/>
					</div>
					<MeasuresCard
						title="Code that you opened again"
						info="Its code was on the screen for a second, then other code, and then it again in the same PR. The first code of a new run, open tests and new commits are no repeat."
						note={`The first two numbers say how often you came to code that you knew${hasBothFlows ? ", so they show if Grouped flows changes that" : ""}. In Code, a look and a normal opening are the same to the app, so the first number there has both. ${caution}`}
						measures={REPEATS}
						groups={groups}
					/>
					<ItemChart
						reviews={groups.flatMap((group) => group.reviews)}
						isFilesApart={isFilesApart}
						isFlowsTogether={isFlowsTogether}
						note="A file and a step are different pieces of work, and the PRs are different too. So a shorter time is no win for a mode. Files and steps of Mixed PRs are in it."
					/>
					<MeasuresCard
						title="Quality before the approval"
						info={`A fast review is not a good review on its own. Each number is for all PRs of the group together, until the first approval. With fewer than ${FEW} PRs there is no percentage. The app never learns about a bug that you missed.`}
						note={caution}
						measures={MEASURES}
						groups={groups}
					/>
					<div className="grid items-start gap-4 xl:grid-cols-2">
						<SizeChart
							title="Lines done, by PR size"
							info="Different changed lines that you marked as Viewed before the approval, as a part of all changed lines."
							rows={bySize(groups, doneShare)}
							kind="share"
							format={formatPercent}
							none="No PR with changed lines"
							more={({ doneLines, openedLines, lines }) =>
								`${formatNumber(doneLines)} of ${formatNumber(lines ?? 0)} lines done, ${formatNumber(openedLines)} opened`
							}
						/>
						<div className="grid content-start gap-4">
							<ScoresCard groups={groups} caution={caution} />
							<RatingCard groups={groups} caution={caution} />
						</div>
						<ChatsCard groups={groups} />
						<CommentsCard groups={groups} />
					</div>
					<Values
						label="Show each PR of this comparison as a table"
						head={PR_HEAD}
						rows={groups.flatMap((group) =>
							group.reviews.map((review) => prRow(group, review)),
						)}
					/>
				</>
			) : null}
		</div>
	);
}

const NO_APPROVAL_TIME =
	"The others are your own, were approved in the remote, or have no approval. Waiting for the agent is not in the time.";

const or = <Value,>(
	value: Value | null,
	format: (value: Value) => string,
): string => (value === null ? "–" : format(value));

const PR_HEAD = [
	"PR",
	"Group",
	"Changed lines",
	"Time on code",
	"Time to approval",
	"For each line",
	"Opened again",
	"Lines done",
	"Chats",
	"Messages",
	"Comments",
	"Understood",
];
const prRow = ({ id, label }: Group, review: Review): string[] => {
	const { again, looks, opens } = review.repeats;
	return [
		`${review.name ?? ""} ${shortId(review.id)}`,
		id === "mixed" ? `${label}: ${modesText([review])}` : label,
		or(review.lines, formatNumber),
		formatTime(codeTime(review)),
		or(review.approvalMs, formatTime),
		or(perLine(review.approvalMs, review.lines), formatPerLine),
		`${again} of ${opens}${looks > 0 ? `, and ${looks} looks` : ""}`,
		or(doneShare(review), formatPercent),
		String(review.chats),
		String(review.messages),
		String(review.comments),
		or(review.understanding, String),
	];
};

// Who is in each group.

/** With few pull requests, each value says more than their middle. */
function middleText(
	values: readonly number[],
	format: (value: number) => string,
): string {
	if (values.length === 0) return "–";
	if (values.length < FEW) return values.map(format).join(" · ");
	return format(median(values) ?? 0);
}

const formatWhole = (value: number) => formatNumber(Math.round(value));

const firstModes = (reviews: readonly Review[]): string =>
	CODE_MODES.map((mode) => ({
		mode,
		times: reviews.filter(({ firstMode }) => firstMode === mode).length,
	}))
		.filter(({ times }) => times > 0)
		.map(({ mode, times }) => `${GROUP_LABELS[mode]} ${times}`)
		.join(" · ") || "–";

/** In which modes the time on code was, the most used one first. */
export const modesText = (reviews: readonly Review[]): string =>
	modeShares(reviews)
		.toSorted((a, b) => b.share - a.share)
		.map(({ mode, share }) => `${GROUP_LABELS[mode]} ${formatPercent(share)}`)
		.join(", ") || "–";

const GROUP_ROWS: {
	name: string;
	hint?: string;
	of: (reviews: readonly Review[]) => string;
}[] = [
	{
		name: "Changed lines",
		of: (all) =>
			middleText(
				known(all, ({ lines }) => lines),
				formatWhole,
			),
	},
	{
		name: "Important lines",
		hint: "High or Critical",
		of: (all) => {
			const lines = known(all, ({ importantLines }) => importantLines);
			return middleText(lines, formatWhole);
		},
	},
	{
		name: "Important part of the PR",
		of: (all) =>
			middleText(
				known(all, importantShare).map(({ part, whole }) => part / whole),
				formatPercent,
			),
	},
	{
		name: "Changed files",
		of: (all) =>
			middleText(
				known(all, ({ files }) => files),
				formatWhole,
			),
	},
	{
		name: "My own PRs",
		of: (all) =>
			all.length === 0
				? "–"
				: `${all.filter(({ isOwn }) => isOwn).length} of ${all.length}${all.length < FEW ? "" : ` (${formatPercent(ownShare(all))})`}`,
	},
	{
		name: "Time in Overview",
		hint: "with the one pager",
		of: (all) =>
			middleText(
				all.map(({ overviewMs }) => overviewMs),
				formatTime,
			),
	},
	{
		name: "Changes of mode",
		of: (all) =>
			middleText(
				all.map(({ modeChanges }) => modeChanges),
				formatNumber,
			),
	},
	{ name: "Opened first in", of: firstModes },
	{ name: "All time on code", hint: "of the group", of: modesText },
];

function GroupsCard({
	groups,
	unopened,
	differences,
	note,
	switches,
}: {
	groups: readonly Group[];
	unopened: readonly Review[];
	differences: string;
	note: string;
	switches: ReactNode;
}) {
	// So that the first value of each row is about the same PR.
	const bySizeOfPr = groups.map((group) => ({
		...group,
		reviews: group.reviews.toSorted((a, b) => (a.lines ?? 0) - (b.lines ?? 0)),
	}));
	return (
		<Card
			title="Which PRs are in each group"
			info={`A PR is in ${CODE_LABEL}, in Flows or in Grouped flows when at least 80% of your time on code was there. All others are Mixed. The full history of a PR decides, and not the filter. A group with no PR is not here.`}
			action={switches}
		>
			{note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
			{groups.length > 0 ? (
				<div className="overflow-x-auto">
					<table className="w-full min-w-[40rem] table-fixed border-collapse text-sm tabular-nums">
						<thead>
							<tr className="border-b text-left align-bottom">
								<th
									scope="col"
									className="w-64 py-2 pr-3 text-xs font-normal text-muted-foreground"
								>
									Median of the group. With fewer than {FEW} PRs: each PR, the
									smallest first.
								</th>
								{groups.map(({ id, label, reviews }) => {
									const short = reviews.filter(isShort).length;
									return (
										<th key={id} scope="col" className="py-2 pr-3 font-medium">
											<GroupName id={id} label={label} />
											<span className="block text-xs font-normal text-muted-foreground">
												{count(reviews.length, "PR")}
												{short > 0 ? `, ${short} under 1 minute on code` : ""}
											</span>
										</th>
									);
								})}
							</tr>
						</thead>
						<tbody>
							{GROUP_ROWS.map(({ name, hint, of }) => (
								<tr key={name} className="border-b last:border-b-0">
									<th
										scope="row"
										className="py-1.5 pr-3 text-left font-normal text-muted-foreground"
									>
										{name}
										{hint ? <span className="text-xs"> ({hint})</span> : null}
									</th>
									{bySizeOfPr.map(({ id, reviews }) => (
										<td key={id} className="py-1.5 pr-3">
											{of(reviews)}
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : null}
			<p className="text-sm text-pretty">{differences}</p>
			{unopened.length > 0 ? (
				<p className="text-xs text-muted-foreground">
					Approved without opening code, so in no group:{" "}
					{unopened
						.map(({ id, name }) => `${name ?? ""} (${shortId(id)})`)
						.join(", ")}
					.
				</p>
			) : null}
		</Card>
	);
}

// The charts by PR size.

type Kind = "time" | "per-line" | "share" | "count";

function scaleOf(
	kind: Kind,
	values: readonly number[],
	format: (value: number) => string,
): Scale {
	if (kind === "time") return factorScale(values, TIME_STEPS, format);
	if (kind === "per-line") return factorScale(values, PER_LINE_STEPS, format);
	if (kind === "share") return evenScale(1, format);
	return evenScale(Math.max(...values, 4), format);
}
/** From 0.01 seconds on. */
const PER_LINE_STEPS = PLAIN_STEPS.map((step) => step * 10);

const SIZE_LINES: Record<string, string> = Object.fromEntries(
	SIZES.map(({ id, label }) => [id, label]),
);

interface SizeChartProps {
	rows: readonly SizeRow[];
	kind: Kind;
	format: (value: number) => string;
	none: string;
	/** Why some pull requests of a group are not here. */
	missing?: string;
	/** More about one pull request, in its tip. */
	more?: (review: Review) => string;
}

function SizeChart({
	title,
	info,
	action,
	...chart
}: SizeChartProps & { title: string; info: string; action?: ReactNode }) {
	return (
		<Card title={title} info={info} action={action}>
			<SizeRows {...chart} title={title} />
		</Card>
	);
}

function SizeRows({
	title,
	rows,
	kind,
	format,
	none,
	missing,
	more,
}: SizeChartProps & { title: string }) {
	const points = rows.flatMap(({ groups }) =>
		groups.flatMap((group) => group.points),
	);
	if (points.length === 0) return <Nothing>{none}</Nothing>;
	const scale = scaleOf(
		kind,
		points.map(({ value }) => value),
		format,
	);
	const middle = (values: readonly { value: number }[]) =>
		values.length < FEW ? null : median(values.map(({ value }) => value));
	const comparable = comparableSizes(rows);
	const isPartOf = groupCounts(rows);
	const hasShort = points.some(({ review }) => isShort(review));
	return (
		<>
			<div className="flex flex-col gap-1 text-xs text-pretty">
				<p>
					{comparable.length > 0
						? `Compare only in one size. ${comparableText(comparable)}`
						: `No size has ${FEW} PRs in two groups yet, so the medians cannot be compared.`}
				</p>
				<p className="text-muted-foreground">
					Each mark is one PR.
					{points.length >= FEW
						? ` The line is the median, from ${FEW} PRs on.`
						: ""}
					{hasShort ? " Hollow: less than 1 minute on code." : ""}
					{kind === "time" || kind === "per-line"
						? " The axis presses long times together."
						: ""}
					{missing && isPartOf ? ` ${isPartOf}. ${missing}` : ""}
				</p>
			</div>
			<div className="flex flex-col text-xs">
				<div
					aria-hidden
					className="grid grid-cols-[4.5rem_7.75rem_minmax(0,1fr)_4.25rem] gap-x-1.5 pb-1 text-[11px] text-muted-foreground"
				>
					<span>Lines</span>
					<span>Group, PRs</span>
					<Axis scale={scale} />
					<span className="text-right">Median</span>
				</div>
				{rows.map(({ size, groups }) => (
					<div
						key={size}
						className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-1.5 border-t py-1.5"
					>
						<div className="pt-1">
							<span className="font-medium">{size}</span>
							<span className="block text-[11px] leading-tight text-muted-foreground">
								{SIZE_LINES[size]}
							</span>
						</div>
						{groups.every((group) => group.points.length === 0) ? (
							<p className="self-center text-muted-foreground">no PRs</p>
						) : (
							<div>
								{groups
									.filter((group) => group.points.length > 0)
									.map(({ group, points: own }) => (
										<div
											key={group.id}
											className="grid grid-cols-[7.75rem_minmax(0,1fr)_4.25rem] items-center gap-x-1.5"
										>
											<GroupName
												id={group.id}
												label={group.label}
												note={String(own.length)}
											/>
											<Spread
												group={group.id}
												scale={scale}
												format={format}
												middle={middle(own)}
												label={`${size}, ${group.label}: ${own.map(({ value }) => format(value)).join(", ")}`}
												values={own.map(({ value, review }) => ({
													id: review.id,
													value,
													isHollow: isShort(review),
													tip: [
														review.name ?? shortId(review.id),
														format(value),
														more?.(review) ?? "",
													]
														.filter(Boolean)
														.join("\n"),
												}))}
											/>
											<span
												className={cn(
													"text-right tabular-nums",
													!comparable.some((each) => each.size === size) &&
														"text-muted-foreground",
												)}
											>
												{middle(own) === null ? (
													<span className="text-[11px] text-muted-foreground">
														too few
													</span>
												) : (
													or(middle(own), format)
												)}
											</span>
										</div>
									))}
								{groups.some((group) => group.points.length === 0) ? (
									<p className="pt-0.5 text-[11px] text-muted-foreground">
										no PRs in{" "}
										{groups
											.filter((group) => group.points.length === 0)
											.map(({ group }) => group.label)
											.join(", ")}
									</p>
								) : null}
							</div>
						)}
					</div>
				))}
				<div className="grid grid-cols-[4.5rem_7.75rem_minmax(0,1fr)_4.25rem] gap-x-1.5 pt-1">
					<Axis scale={scale} className="col-start-3" />
				</div>
			</div>
			<Values
				head={["Size", "Group", "PRs", "Median", "Values"]}
				rows={rows.flatMap(({ size, groups }) =>
					groups
						.filter((group) => group.points.length > 0)
						.map(({ group, points: own }) => [
							size,
							group.label,
							String(own.length),
							or(middle(own), format),
							own
								.map(({ value }) => value)
								.toSorted((a, b) => a - b)
								.map(format)
								.join(", "),
						]),
				)}
				label={`Show the values of "${title}"`}
			/>
		</>
	);
}

/** Most sizes have the same groups, so those are said one time. */
const comparableText = (sizes: readonly ComparableSize[]): string =>
	[...Map.groupBy(sizes, ({ labels }) => labels.join(", "))]
		.map(
			([labels, same]) =>
				`In ${same.map(({ size }) => size).join(", ")}, these have a median: ${labels}.`,
		)
		.join(" ");

/** How many pull requests of each group have a value. Empty when all have one. */
function groupCounts(rows: readonly SizeRow[]): string {
	const counts = (rows[0]?.groups ?? []).map(({ group }) => ({
		group,
		has: rows
			.flatMap(({ groups }) => groups)
			.filter((each) => each.group.id === group.id)
			.reduce((all, { points }) => all + points.length, 0),
	}));
	return counts.some(({ group, has }) => has < group.reviews.length)
		? counts
				.map(
					({ group, has }) =>
						`${group.label} ${has} of ${count(group.reviews.length, "PR")}`,
				)
				.join(", ")
		: "";
}

function Caution({ children }: { children: string }) {
	return <p className="text-xs text-pretty">{children}</p>;
}

function Choice<Id extends string>({
	label,
	options,
	value,
	onChange,
}: {
	label: string;
	options: readonly { id: Id; name: string }[];
	value: Id;
	onChange: (value: Id) => void;
}) {
	return (
		<SegmentedToggleGroup
			aria-label={label}
			multiple={false}
			value={[value]}
			onValueChange={([next]) => {
				const chosen = options.find(({ id }) => id === next);
				if (chosen) onChange(chosen.id);
			}}
		>
			{options.map(({ id, name }) => (
				<SegmentedToggleGroupItem
					key={id}
					value={id}
					className="!flex-none !px-2.5 !text-xs"
				>
					{name}
				</SegmentedToggleGroupItem>
			))}
		</SegmentedToggleGroup>
	);
}

function ChatsCard({ groups }: { groups: readonly Group[] }) {
	const [what, setWhat] = useState<"chats" | "messages">("chats");
	return (
		<SizeChart
			title={`Agent ${what}, by PR size`}
			info="Chats with at least one message of yours, and the messages that you sent."
			action={
				<Choice
					label="Number of"
					options={[
						{ id: "chats", name: "Chats" },
						{ id: "messages", name: "Messages" },
					]}
					value={what}
					onChange={setWhat}
				/>
			}
			rows={bySize(groups, (review) => review[what])}
			kind="count"
			format={formatNumber}
			none="No PR with changed lines"
			more={({ chats, messages }) =>
				`${count(chats, "chat")}, ${count(messages, "message")}`
			}
		/>
	);
}

function CommentsCard({ groups }: { groups: readonly Group[] }) {
	const [what, setWhat] = useState<"all" | "per-100">("all");
	return (
		<SizeChart
			title={`Comments sent${what === "all" ? "" : " for each 100 lines"}, by PR size`}
			info="Comments of the full PR that the remote accepted. A small PR with one comment has many for each 100 lines."
			action={
				<Choice
					label="Number of comments"
					options={[
						{ id: "all", name: "Each PR" },
						{ id: "per-100", name: "Each 100 lines" },
					]}
					value={what}
					onChange={setWhat}
				/>
			}
			rows={bySize(groups, ({ comments, lines }) =>
				what === "all" ? comments : perLine(comments * 100, lines),
			)}
			kind="count"
			format={formatNumber}
			none="No PR with changed lines"
			more={({ comments }) => count(comments, "comment")}
		/>
	);
}

// Importance, quality and the question.

interface GroupsProps {
	groups: readonly Group[];
	/** Stands beside numbers that look like a score. */
	caution: string;
}

function ScoresCard({ groups, caution }: GroupsProps) {
	const rows = ([5, 4, 3, 2, 1] as const).map((score) => ({
		score,
		groups: groups.map((group) => ({
			group,
			share: doneOfScore(group.reviews, score),
		})),
	}));
	const hasScores = rows.some((row) =>
		row.groups.some(({ share }) => share.whole > 0),
	);
	return (
		<Card
			title="Lines done, by importance"
			info="All PRs of a group together: the lines done of each importance, as a part of all its lines with this importance."
		>
			{hasScores ? <Caution>{caution}</Caution> : null}
			{hasScores ? (
				<ul className="flex flex-col text-xs">
					{rows.map(({ score, groups: own }) => (
						<li
							key={score}
							className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 border-t py-2 first:border-t-0"
						>
							<span className="font-medium">{IMPORTANCE_LABELS[score]}</span>
							<div className="flex flex-col gap-1">
								{own.map(({ group, share: { part, whole } }) => (
									<div
										key={group.id}
										className="grid grid-cols-[7.75rem_minmax(0,1fr)_8.5rem] items-center gap-x-2"
									>
										<GroupName
											id={group.id}
											label={group.label}
											note={String(group.reviews.length)}
										/>
										<span className="h-3 overflow-hidden rounded-sm bg-muted">
											<span
												className={cn(
													"block h-full rounded-sm",
													IMPORTANCE_BG_CLASS[score],
												)}
												style={{
													width: `${whole ? (part / whole) * 100 : 0}%`,
												}}
											/>
										</span>
										<span className="text-muted-foreground tabular-nums">
											{whole === 0
												? "no lines"
												: `${group.reviews.length < FEW ? "" : `${formatPercent(part / whole)} · `}${formatNumber(part)} of ${formatNumber(whole)}`}
										</span>
									</div>
								))}
							</div>
						</li>
					))}
				</ul>
			) : (
				<Nothing>No PR of this comparison has scores</Nothing>
			)}
		</Card>
	);
}

/** A number without its unit would read as another one. */
export function measureText(
	{ unit, none = "–" }: Measure,
	{ value, share, prs }: MeasureValue,
	/** A percentage of two pull requests looks like more than it is. */
	hasPercent: boolean,
): { value: string; of: string } {
	if (value === null) return { value: prs === 0 ? none : "–", of: "" };
	const format = unit === "time" ? formatTime : formatNumber;
	const counted = `${format(share.part)} of ${format(share.whole)}`;
	switch (unit) {
		case "percent":
		case "time":
			return hasPercent
				? { value: formatPercent(value), of: counted }
				: { value: counted, of: "" };
		case "per-100":
			return {
				value: formatNumber(value * 100),
				of: count(share.part, "comment"),
			};
		case "count":
			return { value: formatNumber(value), of: `in ${count(prs, "PR")}` };
		case "answer":
			return {
				value:
					prs < FEW ? formatNumber(value) : `median ${formatNumber(value)}`,
				of: count(prs, "answer"),
			};
	}
}

function MeasuresCard({
	title,
	info,
	note,
	measures,
	groups,
}: {
	title: string;
	info: string;
	note: string;
	measures: readonly Measure[];
	groups: readonly Group[];
}) {
	return (
		<Card title={title} info={info}>
			<Caution>{note}</Caution>
			<div className="overflow-x-auto">
				<table className="w-full min-w-[44rem] table-fixed border-collapse text-sm tabular-nums">
					<thead>
						<tr className="border-b text-left">
							<th scope="col" className="w-[38%] py-2 pr-3">
								<span className="sr-only">Measure</span>
							</th>
							{groups.map(({ id, label, reviews }) => (
								<th key={id} scope="col" className="py-2 pr-3 font-medium">
									<GroupName id={id} label={label} />
									<span className="block text-xs font-normal text-muted-foreground">
										{count(reviews.length, "PR")}
									</span>
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{measures.map((each) => (
							<tr key={each.id} className="border-b last:border-b-0">
								<th scope="row" className="py-1.5 pr-3 text-left font-normal">
									{each.label}
									<span className="block text-xs text-muted-foreground">
										{each.hint}
									</span>
								</th>
								{groups.map(({ id, reviews }) => {
									const text = measureText(
										each,
										measure(each, reviews),
										reviews.length >= FEW,
									);
									return (
										<td key={id} className="py-1.5 pr-3 align-top">
											{text.value}{" "}
											<span className="text-xs text-muted-foreground">
												{text.of && `(${text.of})`}
											</span>
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</Card>
	);
}

function RatingCard({ groups, caution }: GroupsProps) {
	const scale = evenScale(5, String, 1);
	const rows = groups.map((group) => ({
		group,
		values: group.reviews.flatMap(({ id, name, understanding }) =>
			understanding === null
				? []
				: [
						{
							id,
							value: understanding,
							tip: `${name ?? shortId(id)}\n${understanding} of 5`,
						},
					],
		),
	}));
	return (
		<Card
			title="How well you understood the PR"
			info="Your own answer to the question after an approval, from 1 (not at all) to 5 (fully)."
		>
			{rows.every(({ values }) => values.length === 0) ? (
				<Nothing>
					No answers yet. The app asks one question after you approve a PR here.
				</Nothing>
			) : (
				<div className="flex flex-col gap-2 text-xs">
					<Caution>{caution}</Caution>
					{rows.map(({ group, values }) => (
						<div
							key={group.id}
							className="grid grid-cols-[11.5rem_minmax(0,1fr)_4.5rem] items-center gap-x-2"
						>
							<GroupName
								id={group.id}
								label={group.label}
								note={count(values.length, "answer")}
							/>
							{values.length === 0 ? (
								<span className="text-muted-foreground">no answers</span>
							) : (
								<Spread
									group={group.id}
									values={values}
									scale={scale}
									middle={null}
									format={String}
									what="answer"
									label={`${group.label}: ${values.map(({ value }) => value).join(", ")}`}
								/>
							)}
							<span className="text-right tabular-nums">
								{values.length < FEW
									? ""
									: `median ${median(values.map(({ value }) => value))}`}
							</span>
						</div>
					))}
					<div className="grid grid-cols-[11.5rem_minmax(0,1fr)_4.5rem] gap-x-2">
						<Axis scale={scale} className="col-start-2" />
					</div>
				</div>
			)}
		</Card>
	);
}

export const sizeText = (lines: number | null): string => {
	const size = sizeOf(lines);
	return size ? `${size} (${SIZE_LINES[size]} changed lines)` : "unknown";
};
