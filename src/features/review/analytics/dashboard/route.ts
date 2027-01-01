import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { logger } from "../../../../core/logger";
import type { Recorder } from "../recorder";
import { type DashboardAnswer, DeleteSchema, FilterSchema } from "./model";
import { readInProcess, runJob } from "./process";

const PATH = "/api/analytics/";

const fail = (error: string, status: number) =>
	Response.json({ error }, { status });

/** The requests of the dashboard. Null when the path is not one of them. */
export async function handleDashboard(
	request: Request,
	url: URL,
	{
		recorder,
		currentPr,
	}: { recorder: Recorder | null; currentPr: () => Promise<string> },
): Promise<Response | null> {
	if (!url.pathname.startsWith(PATH)) return null;
	const job = `${request.method} ${url.pathname.slice(PATH.length)}`;
	if (!recorder || !(await recorder.isEnabled()))
		return fail("Feature disabled", 404);
	// What happened in the last second is still in memory.
	await recorder.save();
	try {
		switch (job) {
			case "POST dashboard": {
				const filter = FilterSchema.safeParse(await bodyOf(request));
				if (!filter.success) return fail("Invalid filter", 400);
				const answer: DashboardAnswer = {
					...(await readInProcess(recorder.path, filter.data, request.signal)),
					currentPr: await currentPr(),
					isRecording: recorder.isRecording,
				};
				return Response.json(answer);
			}
			case "POST delete": {
				const body = DeleteSchema.safeParse(await bodyOf(request));
				if (!body.success) return fail("Invalid pull requests", 400);
				await runJob({
					kind: "delete",
					path: recorder.path,
					prs: body.data.prs,
				});
				return new Response(null, { status: 204 });
			}
			case "GET export":
				return await exportFile(
					recorder.path,
					url.searchParams.get("names") === "hidden",
				);
			default:
				return fail("Not found", 404);
		}
	} catch (error) {
		if (request.signal.aborted) return new Response(null, { status: 499 });
		logger.warn("review.analytics.dashboard-failed", { error });
		return fail(error instanceof Error ? error.message : String(error), 500);
	}
}

const bodyOf = (request: Request): Promise<unknown> =>
	request.json().catch(() => null);

async function exportFile(
	path: string,
	hidesNames: boolean,
): Promise<Response> {
	const dir = await mkdtemp(join(tmpdir(), "mole-analytics-"));
	try {
		const target = join(dir, "export.db");
		await runJob({ kind: "export", path, target, hidesNames });
		return new Response(await Bun.file(target).bytes(), {
			headers: {
				"content-type": "application/vnd.sqlite3",
				"content-disposition": `attachment; filename="mole-tools-analytics${hidesNames ? "-without-names" : ""}.db"`,
			},
		});
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
