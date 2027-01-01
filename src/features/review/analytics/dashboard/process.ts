import { startSecondProcess } from "../../../../shared/second-process";
import type { Dashboard, Filter } from "./model";

/** The hidden command of the second process. It is not in the help. */
export const ANALYTICS_COMMAND = "__analytics";

export type AnalyticsJob = { path: string } & (
	| { kind: "read"; filter: Filter }
	| { kind: "delete"; prs: Filter["prs"] }
	| { kind: "export"; target: string; hidesNames: boolean }
);

const LIMIT_MS = 60_000;

export const readInProcess = async (
	path: string,
	filter: Filter,
	signal: AbortSignal,
): Promise<Dashboard> =>
	JSON.parse(await runJob({ kind: "read", path, filter }, signal));

/**
 * Works on the file in a second process of this app. SQLite would stop the review server
 * until a question over months of events is answered.
 */
export async function runJob(
	job: AnalyticsJob,
	signal?: AbortSignal,
): Promise<string> {
	signal?.throwIfAborted();
	const child = startSecondProcess(ANALYTICS_COMMAND, JSON.stringify(job));
	const stop = () => child.kill("SIGKILL");
	signal?.addEventListener("abort", stop);
	const timeout = setTimeout(stop, LIMIT_MS);
	try {
		const [output, errors, exitCode] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);
		signal?.throwIfAborted();
		if (exitCode !== 0)
			throw new Error(errors.trim() || "The analytics took too long");
		return output;
	} finally {
		clearTimeout(timeout);
		signal?.removeEventListener("abort", stop);
	}
}
