import { cn } from "cn";
import { type ReactNode, useState } from "react";
import { IMPORTANCE_LABELS } from "../../../../../shared/importance-labels";
import { FEW } from "../../../analytics/dashboard/comparison";
import type { General, Runs } from "../../../analytics/dashboard/model";
import { median, sum } from "../../../analytics/dashboard/stats";
import { IMPORTANCE_BG_CLASS } from "../../importance";
import { count, formatNumber, formatPercent, formatTime } from "./format";
import { Card, Info, Nothing, Switch, Values } from "./parts";
import { Axis, Spread } from "./Spread";
import { factorScale, TIME_STEPS } from "./scale";

/** The numbers about all reviews: what happened in the range. */
export function GeneralPart({ general }: { general: General }) {
	return (
		<div className="flex flex-col gap-4">
			<Tiles general={general} />
			<div className="grid items-start gap-4 lg:grid-cols-2">
				<div className="grid gap-4">
					<ImportanceCard general={general} />
					<OverviewCard general={general} />
					<ToolsCard general={general} />
				</div>
				<div className="grid gap-4">
					<FileTimeCard general={general} />
					<RunsCard general={general} />
					<RemoteCard general={general} />
				</div>
			</div>
		</div>
	);
}

function Tiles({ general }: { general: General }) {
	const { comments, reviewMs, chatMs } = general;
	const time = atLeastOneSecond(sum(reviewMs));
	const middle = middleOf(reviewMs);
	return (
		<dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 2xl:grid-cols-8">
			<Tile
				label="PRs reviewed"
				info="PRs with at least one file or step that you marked as Viewed in this range."
				value={general.reviewed}
				more="with at least one mark"
				none="No file or step was marked"
			/>
			<Tile
				label="PRs approved"
				info="PRs whose first approval is in this range, and that you did not take back. In the remote means in GitHub or GitLab, and not in this app."
				value={general.approved}
				more={`${formatNumber(general.approvedInRemote)} in the remote`}
				none="No approval"
			/>
			<Tile
				label="Lines done"
				info="Different changed lines of files and steps that you marked as Viewed. A line counts one time, also when you marked it in two modes. Opened has the lines that were on the screen, marked or not."
				value={general.doneLines}
				more={`${formatNumber(general.openedLines)} opened`}
				none={
					general.openedLines > 0
						? `${formatNumber(general.openedLines)} opened, none marked`
						: "No code was opened"
				}
			/>
			<Tile
				label="Files done"
				info="Different files of each PR that you marked as Viewed. In Flows, a file is done when its last step is."
				value={general.doneFiles}
				more={`${formatNumber(general.openedFiles)} opened`}
				none={
					general.openedFiles > 0
						? `${formatNumber(general.openedFiles)} opened, none marked`
						: "No file was opened"
				}
			/>
			<Tile
				label="Comments sent"
				info="Comments that the remote accepted. A comment that you opened and cancelled is not sent."
				value={comments.sent}
				more={`${formatNumber(comments.fromChat)} written from a chat`}
				none={
					comments.opened > 0
						? `${formatNumber(comments.opened)} opened, none sent`
						: "No comments"
				}
			/>
			<Tile
				label="Agent chats"
				info="Chats with at least one message of yours."
				value={general.chats}
				more={`${count(general.messages, "message")}, ${count(general.answers, "answer")}`}
				none="No chat with the agent"
			/>
			<Tile
				label="Time in reviews"
				info="Active time: the page is in front, and you did something in the last two minutes. Waiting for the agent is not in it."
				value={time}
				format={formatTime}
				more={middle === null ? "" : `median ${formatTime(middle)} a PR`}
				none="No active time"
			/>
			<Tile
				label="Time in chats"
				info="The part of the time in reviews in which you worked in the agent panel."
				value={chatMs}
				format={formatTime}
				more={time > 0 ? `${formatPercent(chatMs / time)} of the time` : ""}
				none="No time in a chat"
			/>
		</dl>
	);
}

const atLeastOneSecond = (ms: number) => (ms < 1_000 ? 0 : ms);

/** A dash is not a zero: it says that there is no data. */
function Tile({
	label,
	info,
	value,
	more,
	none,
	format = formatNumber,
}: {
	label: string;
	info: string;
	value: number;
	more?: string;
	none: string;
	format?: (value: number) => string;
}) {
	return (
		<div className="flex min-w-0 flex-col rounded-2xl border bg-card px-4 py-3">
			<dt className="flex items-center gap-0.5 text-xs whitespace-nowrap text-muted-foreground">
				{label}
				<Info about={label} text={info} />
			</dt>
			<dd className="flex flex-col">
				<span className="text-2xl font-semibold tracking-tight whitespace-nowrap tabular-nums">
					{value === 0 ? "–" : format(value)}
				</span>
				<span className="text-xs text-muted-foreground tabular-nums">
					{value === 0 ? none : more}
				</span>
			</dd>
		</div>
	);
}

const SCORES = [5, 4, 3, 2, 1] as const;

function ImportanceCard({ general }: { general: General }) {
	const { doneByScore, allByScore, prsWithoutScores } = general;
	const hasScores = SCORES.some((score) => allByScore[score] > 0);
	const rows = SCORES.map((score) => ({
		score,
		done: doneByScore[score],
		all: allByScore[score],
	}));
	return (
		<Card
			title="Importance of the lines done"
			info="Changed lines of each importance that you marked as Viewed, as a part of all such lines in the PRs that you opened."
		>
			{hasScores ? (
				<>
					<ul className="flex flex-col gap-2 text-xs">
						{rows.map(({ score, done, all }) => (
							<li
								key={score}
								className="grid grid-cols-[4.5rem_minmax(0,1fr)_10rem] items-center gap-3"
							>
								<span>{IMPORTANCE_LABELS[score]}</span>
								<span className="h-3.5 overflow-hidden rounded-sm bg-muted">
									<span
										className={cn(
											"block h-full rounded-sm",
											IMPORTANCE_BG_CLASS[score],
										)}
										style={{ width: `${all ? (done / all) * 100 : 0}%` }}
									/>
								</span>
								<span className="text-muted-foreground tabular-nums">
									{all
										? `${formatPercent(done / all)} · ${formatNumber(done)} of ${formatNumber(all)}`
										: "no lines"}
								</span>
							</li>
						))}
					</ul>
					{prsWithoutScores > 0 ? (
						<p className="text-xs text-muted-foreground">
							{count(prsWithoutScores, "PR has", "PRs have")} no scores here,
							and {prsWithoutScores === 1 ? "is" : "are"} not in this chart.
						</p>
					) : null}
				</>
			) : (
				<Nothing>No lines with an importance in this range</Nothing>
			)}
		</Card>
	);
}

const middleOf = (values: readonly number[]) =>
	values.length < FEW ? null : median(values);
const timeRow = (name: string, values: readonly number[]) => [
	name,
	String(values.length),
	values.length === 0 ? "–" : formatTime(median(values) ?? 0),
	values.length === 0 ? "–" : formatTime(Math.min(...values)),
	values.length === 0 ? "–" : formatTime(Math.max(...values)),
];
const TIME_HEAD = ["", "Number", "Median", "Shortest", "Longest"];

/** Some rows of times over one axis. None of them is about a mode. */
function Times({
	rows,
	what,
}: {
	rows: readonly { name: string; values: readonly number[] }[];
	what: string;
}) {
	const all = rows.flatMap(({ values }) => values);
	if (all.length === 0) return null;
	const scale = factorScale(all, TIME_STEPS, formatTime);
	return (
		<div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 text-xs">
			{rows.map(({ name, values }) => {
				const middle = middleOf(values);
				return (
					<div key={name} className="contents">
						<span className="flex flex-col whitespace-nowrap">
							{name}
							<span className="text-muted-foreground tabular-nums">
								{count(values.length, what)}
							</span>
						</span>
						<Spread
							group="none"
							values={values.map((value, index) => ({
								value,
								id: String(index),
								tip: formatTime(value),
							}))}
							scale={scale}
							middle={middle}
							format={formatTime}
							what={what}
							label={`${name}: ${timeRow(name, values).slice(1).join(", ")}`}
						/>
						<Middle middle={middle} isEmpty={values.length === 0} />
					</div>
				);
			})}
			<Axis scale={scale} className="col-start-2" />
		</div>
	);
}

function Middle({
	middle,
	isEmpty,
}: {
	middle: number | null;
	isEmpty: boolean;
}) {
	return (
		<span className="flex w-20 flex-col tabular-nums">
			{isEmpty ? (
				<span className="text-muted-foreground">no data</span>
			) : middle === null ? (
				<span className="text-muted-foreground">too few for a median</span>
			) : (
				<>
					<span className="text-muted-foreground">median</span>
					{formatTime(middle)}
				</>
			)}
		</span>
	);
}

function FileTimeCard({ general }: { general: General }) {
	const [withFiles, setWithFiles] = useState(false);
	const { layers, both } = general.fileMs;
	const values = withFiles ? both : layers;
	return (
		<Card
			title={`View time for each file, in Layers${withFiles ? " and Files" : ""}`}
			info="How long the diff of one file was on the screen, in active time. A file of two PRs counts two times."
			action={
				<Switch
					label="Add the tab Files"
					isOn={withFiles}
					onChange={setWithFiles}
				/>
			}
		>
			{values.length === 0 ? (
				<Nothing>
					{both.length > 0
						? "No file was opened in Layers. Files has some."
						: "No file was opened in Layers in this range"}
				</Nothing>
			) : (
				<>
					<Times rows={[{ name: "Each file", values }]} what="file" />
					<Values head={TIME_HEAD} rows={[timeRow("Each file", values)]} />
				</>
			)}
		</Card>
	);
}

function OverviewCard({ general }: { general: General }) {
	const rows = [
		{ name: "Overview", values: general.overviewMs },
		{ name: "One pager", values: general.onePagerMs },
	];
	return (
		<Card
			title="View time of Overview and one pager"
			info="Active time of each PR on the description and on the one pager."
		>
			{rows.every(({ values }) => values.length === 0) ? (
				<Nothing>Overview was not open in this range</Nothing>
			) : (
				<>
					<Times rows={rows} what="PR" />
					<Values
						head={TIME_HEAD}
						rows={rows.map(({ name, values }) => timeRow(name, values))}
					/>
				</>
			)}
		</Card>
	);
}

const KINDS: { id: keyof General["runs"]; name: string }[] = [
	{ id: "layers", name: "Layers" },
	{ id: "importance", name: "Importance" },
	{ id: "flows", name: "Flows" },
	{ id: "onePager", name: "One pager" },
];
const ended = ({ failed, stopped }: Runs): string =>
	[
		failed > 0 ? `${failed} failed` : "",
		stopped > 0 ? `${stopped} stopped` : "",
	]
		.filter(Boolean)
		.join(", ");

function RunsCard({ general: { runs, waitingMs } }: { general: General }) {
	const rows = KINDS.map(({ id, name }) => ({
		name,
		values: runs[id].durations,
		ended: ended(runs[id]),
	}));
	const isEmpty = rows.every(
		(row) => row.values.length === 0 && row.ended === "",
	);
	const others = rows.filter((row) => row.ended !== "");
	return (
		<Card
			title="How long the agent works"
			info="The time of each finished run. You do not wait for most of it: Layers and Files open at once."
		>
			{isEmpty ? (
				<Nothing>The agent made nothing in this range</Nothing>
			) : (
				<>
					<Times rows={rows} what="run" />
					<p className="text-xs text-muted-foreground">
						You waited {formatTime(waitingMs)} for Flows and one pagers.
						{others.length > 0
							? ` Not finished: ${others.map((row) => `${row.name} ${row.ended}`).join("; ")}.`
							: " Each run finished."}
					</p>
					<Values
						head={[...TIME_HEAD, "Not finished"]}
						rows={rows.map((row) => [
							...timeRow(row.name, row.values),
							row.ended || "0",
						])}
					/>
				</>
			)}
		</Card>
	);
}

function Counts({ rows }: { rows: readonly [string, ReactNode][] }) {
	return (
		<dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-sm">
			{rows.map(([name, value]) => (
				<div key={name} className="contents">
					<dt className="text-muted-foreground">{name}</dt>
					<dd className="text-right tabular-nums">{value}</dd>
				</div>
			))}
		</dl>
	);
}

function ToolsCard({ general: { tools } }: { general: General }) {
	const isEmpty = Object.values(tools).every((value) => value === 0);
	return (
		<Card title="Use of the tools" info="How often you used each one.">
			{isEmpty ? (
				<Nothing>No tags, one pagers or panel changes in this range</Nothing>
			) : (
				<Counts
					rows={[
						["Lines or ranges tagged for a chat", tools.taggedLines],
						["Files tagged for a chat", tools.taggedFiles],
						["One pagers made", tools.onePagersMade],
						["One pagers changed by a chat", tools.onePagersEdited],
						["Agent panel opened", tools.panelOpened],
						[
							"Agent panel changed to docked / floating",
							`${tools.panelDocked} / ${tools.panelFloated}`,
						],
					]}
				/>
			)}
		</Card>
	);
}

function RemoteCard({ general: { remote } }: { general: General }) {
	const isEmpty = Object.values(remote).every((value) => value === 0);
	return (
		<Card
			title="Finished in GitHub or GitLab"
			info="What the app sees when you open a PR again. It does not know about a PR that you never open again."
		>
			{isEmpty ? (
				<Nothing>Nothing was finished outside of this app</Nothing>
			) : (
				<Counts
					rows={[
						["PRs opened there from here", remote.opened],
						["PRs approved there", remote.approved],
						["Comments that you wrote there", remote.comments],
					]}
				/>
			)}
		</Card>
	);
}
