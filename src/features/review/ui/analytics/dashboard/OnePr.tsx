import {
	approvalTime,
	CODE_LABEL,
	doneShare,
	FEW,
	flowsShare,
	GROUP_LABELS,
	groupOf,
	known,
	MEASURES,
	measure,
	medianOf,
	perLine,
} from "../../../analytics/dashboard/comparison";
import type { Review } from "../../../analytics/dashboard/model";
import { median } from "../../../analytics/dashboard/stats";
import { measureText, sizeText } from "./ComparisonPart";
import { shortId } from "./filter";
import { count, formatPercent, formatPerLine, formatTime } from "./format";
import { ItemChart } from "./ItemChart";
import { Card, Nothing } from "./parts";

/** One pull request is no group. It is beside the others of its size. */
export function OnePr({
	review,
	peers,
}: {
	review: Review | undefined;
	peers: readonly Review[];
}) {
	if (!review)
		return (
			<Card title="This PR">
				<Nothing>The review of this PR did not end in this range.</Nothing>
			</Card>
		);
	const flows = flowsShare(review);
	const group = groupOf(review);
	const rows = [
		...(
			[
				["Time to approval", approvalTime, formatTime],
				[
					"Time for each changed line",
					(each: Review) => perLine(approvalTime(each), each.lines),
					formatPerLine,
				],
				["Lines done", doneShare, formatPercent],
			] as const
		).map(([name, numberOf, format]) => {
			const own = numberOf(review);
			const middle = median(known(peers, numberOf));
			return {
				name,
				hint: "",
				own: own === null ? "–" : format(own),
				of: "",
				others: middle === null ? "–" : format(middle),
			};
		}),
		...MEASURES.map((each) => {
			const text = measureText(each, measure(each, [review]), true);
			const middle = medianOf(each, peers);
			return {
				name: each.label,
				hint: each.hint,
				own: text.value,
				of: each.unit === "percent" ? text.of : "",
				others: measureText(
					each,
					{ value: middle, share: { part: 0, whole: 0 }, prs: 1 },
					true,
				).value,
			};
		}),
	];
	return (
		<div className="flex flex-col gap-4">
			<p className="rounded-2xl border bg-card p-4 text-sm">
				<strong className="font-medium">
					{review.name ?? shortId(review.id)}
				</strong>{" "}
				<span className="text-muted-foreground">{shortId(review.id)}</span>
				<br />
				{flows === null || group === null
					? "You opened no code of this PR, so it is in no group."
					: `This PR is in ${group === "layers" ? CODE_LABEL : GROUP_LABELS[group]}: ${formatPercent(flows)} of your time on code in Flows, and ${formatPercent(1 - flows)} in ${CODE_LABEL}.`}{" "}
				A comparison of the modes needs more PRs.
			</p>
			<Card
				title="This PR beside others of its size"
				info="The others are all PRs of the same size whose review ended in this range, in each group."
			>
				<table className="w-full table-fixed border-collapse text-sm tabular-nums">
					<thead>
						<tr className="border-b text-left">
							<th scope="col" className="w-1/2 py-2 pr-3">
								<span className="sr-only">Measure</span>
							</th>
							<th scope="col" className="py-2 pr-3 font-medium">
								This PR
							</th>
							<th scope="col" className="py-2 pr-3 font-medium">
								Median of {count(peers.length, "other PR")}
								<span className="block text-xs font-normal text-muted-foreground">
									Size {sizeText(review.lines)}
									{peers.length < FEW ? `. It needs ${FEW} PRs.` : ""}
								</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{rows.map(({ name, hint, own, of, others }) => (
							<tr key={name} className="border-b last:border-b-0">
								<th scope="row" className="py-1.5 pr-3 text-left font-normal">
									{name}
									{hint ? (
										<span className="block text-xs text-muted-foreground">
											{hint}
										</span>
									) : null}
								</th>
								<td className="py-1.5 pr-3 align-top">
									{own}{" "}
									<span className="text-xs text-muted-foreground">
										{of && `(${of})`}
									</span>
								</td>
								<td className="py-1.5 pr-3 align-top text-muted-foreground">
									{peers.length < FEW ? "–" : others}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</Card>
			<ItemChart reviews={[review]} isFilesApart={false} />
		</div>
	);
}
