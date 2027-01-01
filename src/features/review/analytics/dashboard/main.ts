import { writeAnswer } from "../../../../shared/second-process";
import { deleteEvents, exportEvents, readDashboard } from "./database";
import type { AnalyticsJob } from "./process";

/** The second process: one job on stdin, and its answer on stdout. */
export async function runAnalyticsJob(): Promise<void> {
	const job: AnalyticsJob = await Bun.stdin.json();
	if (job.kind === "read")
		await writeAnswer(JSON.stringify(readDashboard(job.path, job.filter)));
	else if (job.kind === "delete") deleteEvents(job.path, job.prs);
	else exportEvents(job.path, job.target, job.hidesNames);
}
