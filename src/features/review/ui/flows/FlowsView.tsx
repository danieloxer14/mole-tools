import { type ReactNode, useEffect } from "react";
import type {
	BuildFailure,
	BuildProgress,
	FlowsContent,
	FlowsSnapshot,
} from "../../flows/schema";
import { Alert } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import type { FlowsHost } from "./context";
import { FlowsPage } from "./FlowsPage";
import { Centered } from "./parts";
import type { UseFlowsResult } from "./use-flows";

interface ReviewUpdates {
	/** The PR has commits that the review does not have. */
	hasNewCommits: boolean;
	/** The review moves to another revision now. */
	isSyncing: boolean;
	/** Brings the review to the last commit, and then makes the flows again. */
	onRebuild: () => void;
}

/** The third view: a page to make flows, or the flows. */
export function FlowsView({
	flows,
	host,
	...review
}: ReviewUpdates & {
	flows: UseFlowsResult;
	host: FlowsHost;
}) {
	const { snapshot, error, hasNews, forgetNews } = flows;
	useEffect(() => {
		if (hasNews) forgetNews();
	}, [hasNews, forgetNews]);
	return (
		<section
			aria-label="Flows"
			className="flex min-h-0 min-w-0 flex-col overflow-hidden"
		>
			{error ? <Alert variant="destructive">{error}</Alert> : null}
			{snapshot ? (
				<Body flows={flows} snapshot={snapshot} host={host} {...review} />
			) : error ? null : (
				<Centered>
					<Spinner />
				</Centered>
			)}
		</section>
	);
}

function Body({
	flows: { shown, create, stop, setViewed },
	snapshot,
	host,
	hasNewCommits,
	isSyncing,
	onRebuild,
}: ReviewUpdates & {
	flows: UseFlowsResult;
	snapshot: FlowsSnapshot;
	host: FlowsHost;
}) {
	const { build, diff, size, outOfDate, wasRejected } = snapshot;
	const reason = rebuildReason(snapshot, hasNewCommits);
	const progress = build?.status === "running" ? build.progress : null;
	const failure = build?.status === "failed" ? build.failure : null;
	const hasFlows = (shown?.content.flows.length ?? 0) > 0;
	const viewedCount = Object.keys(shown?.content.viewed ?? {}).length;
	// The saved flows are complete, also when a new build runs.
	const isBuilding =
		build?.status === "running" && build.buildId === shown?.buildId;
	if (shown && diff && (hasFlows || !isBuilding))
		return (
			<>
				{progress ? (
					<Row>
						<Spinner aria-hidden className="size-3.5" />
						<BuildSteps progress={progress} className="flex gap-4" />
						<StopButton onStop={stop} />
					</Row>
				) : null}
				{failure ? (
					<Row>
						<span className="text-destructive">{failureText(failure)}</span>
						<Button type="button" size="xs" onClick={() => create()}>
							Retry
						</Button>
						<Button type="button" size="xs" variant="outline" onClick={stop}>
							Close
						</Button>
					</Row>
				) : null}
				{reason && !progress ? (
					<Row>
						<span>{reason}</span>
						<Button
							type="button"
							size="xs"
							disabled={isSyncing}
							onClick={onRebuild}
						>
							Rebuild
						</Button>
					</Row>
				) : null}
				{snapshot.file?.lostMarks && viewedCount === 0 ? (
					<Row>
						No step kept its viewed mark, because Git no longer has the commits
						of the flows before these.
					</Row>
				) : null}
				{progress ? null : (
					<Notes
						notes={shown.content.notes}
						hasFlows={hasFlows}
						// A rebuild asks everything again.
						onRetry={reason ? undefined : () => create()}
					/>
				)}
				<FlowsPage
					// Another choice has other tabs, so the place starts again.
					key={`${shown.buildId} ${host.groupsFlows}`}
					{...shown}
					diff={diff}
					isBuilding={isBuilding}
					outOfDate={outOfDate}
					oldScores={snapshot.oldScores}
					setViewed={setViewed}
					host={host}
				/>
			</>
		);
	if (progress)
		return (
			<Centered>
				<Spinner aria-hidden />
				<BuildSteps progress={progress} className="space-y-1" />
				<p className="text-xs text-muted-foreground">
					You can review in Code. The first flow shows here when it is ready.
				</p>
				<StopButton onStop={stop} />
			</Centered>
		);
	if (failure)
		return (
			<Centered>
				<Alert variant="destructive">{failureText(failure)}</Alert>
				<Button type="button" onClick={() => create()}>
					Retry
				</Button>
			</Centered>
		);
	return (
		<Centered>
			{wasRejected ? (
				<p className="text-muted-foreground">
					The saved flows are from another version of mole-tools, so they cannot
					be shown. Their file is kept.
				</p>
			) : null}
			{size.changedLines === 0 ? (
				<p>There is nothing to show, because the PR has no changed lines.</p>
			) : (
				<>
					<p>
						Follow what a user does through the changed code, one small step at
						a time.
					</p>
					<Button type="button" onClick={() => create()}>
						Create flows
					</Button>
					<p className="text-xs text-muted-foreground">
						{size.changedLines.toLocaleString("en")} changed lines. About{" "}
						{size.calls} calls to the agent.
					</p>
				</>
			)}
		</Centered>
	);
}

/** Why the user can want new flows. Null when these are the newest. */
function rebuildReason(
	{ file, outOfDate, promptChanged }: FlowsSnapshot,
	hasNewCommits: boolean,
): ReactNode {
	if (!file) return null;
	if (outOfDate)
		return (
			<>
				<strong className="font-medium">Out of date.</strong> The review has
				newer commits, so these flows are only to read. Add comments in Code.
			</>
		);
	if (hasNewCommits)
		return (
			<>
				<strong className="font-medium">Out of date.</strong> The PR has newer
				commits.
			</>
		);
	return promptChanged
		? "The Flows prompt changed after these flows were made."
		: null;
}

const WORK: Record<keyof BuildProgress, string> = {
	steps: "Steps",
	flows: "Flows",
	tests: "Tests",
	texts: "Texts",
};

/** One line for each kind of work. */
function BuildSteps({
	progress,
	className,
}: {
	progress: BuildProgress;
	className: string;
}) {
	return (
		<ul aria-label="Making flows" className={`${className} tabular-nums`}>
			{(["steps", "flows", "tests", "texts"] as const).map((kind) => {
				const { done, total } = progress[kind];
				// Many PRs have no test that the agent must look at.
				if (kind === "tests" && total === 0) return null;
				return (
					<li key={kind}>
						{WORK[kind]}{" "}
						<span className="text-muted-foreground">
							{total === 0 ? "waiting" : `${done} of ${total}`}
						</span>
					</li>
				);
			})}
		</ul>
	);
}

const NO_ANALYSIS: Record<
	NonNullable<FlowsContent["notes"]["noAnalysis"]>,
	string
> = {
	"no-typescript":
		"Links from the code need TypeScript or JavaScript, and this PR has none.",
	time: "There are no links from the code, because the analysis took too long.",
	memory:
		"There are no links from the code, because the analysis needed too much memory.",
	failed: "There are no links from the code, because the analysis failed.",
};

/** What the build could not do. */
function Notes({
	notes: { noAnalysis, failedCalls },
	hasFlows,
	onRetry,
}: {
	notes: FlowsContent["notes"];
	hasFlows: boolean;
	onRetry?: () => void;
}) {
	const failed = Object.values(failedCalls).reduce(
		(sum, count) => sum + count,
		0,
	);
	return (
		<>
			{failed > 0 ? (
				<Row>
					<span>
						{failed === 1
							? "The agent gave no answer to 1 question"
							: `The agent gave no answer to ${failed} questions`}
						, so some flows, links or texts are missing.
					</span>
					{onRetry ? (
						<Button type="button" size="xs" onClick={onRetry}>
							Retry
						</Button>
					) : null}
				</Row>
			) : null}
			{noAnalysis ? (
				<Row>
					{NO_ANALYSIS[noAnalysis]}
					{hasFlows ? " All arrows are from the AI." : null}
				</Row>
			) : null}
		</>
	);
}

const FAILURES: Record<BuildFailure["kind"], string> = {
	agent: "The agent could not make the steps.",
	"pr-changed": "The PR changed during the build.",
	"not-saved": "The flows could not be saved.",
	bug: "This is a bug in mole-tools.",
};
const failureText = ({ kind, detail }: BuildFailure) =>
	detail ? `${FAILURES[kind]} ${detail}` : FAILURES[kind];

function StopButton({ onStop }: { onStop: () => void }) {
	return (
		<Button type="button" size="xs" variant="outline" onClick={onStop}>
			Stop
		</Button>
	);
}

function Row({ children }: { children: ReactNode }) {
	return (
		<div className="flex shrink-0 items-center gap-3 border-b px-3 py-1 text-xs last:border-b-0">
			{children}
		</div>
	);
}
