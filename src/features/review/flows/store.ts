import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { logger } from "../../../core/logger";
import type { ParsedFileDiff } from "../../../shared/diff-parse";
import { importanceRevisionKey } from "../../../shared/importance-revision-key";
import {
	type ImportanceFile,
	readImportanceResult,
	writeImportanceResult,
} from "../importance";
import { createQueue } from "./queue";
import { type FlowsContent, type FlowsFile, FlowsFileSchema } from "./schema";

export interface SavedFlows {
	file: FlowsFile;
	/** The final diff of the build. Git can delete the old commits after a force push. */
	diff: ParsedFileDiff[];
}

const SCORES = "importance.json";

export const isSameRevision = (
	a: FlowsFile["revision"],
	b: FlowsFile["revision"],
): boolean => importanceRevisionKey(a) === importanceRevisionKey(b);

/**
 * Keeps the scores of the review before it moves to another revision, for flows that
 * stay on the old one.
 */
export async function keepScores(
	dir: string,
	scoresPath: string,
): Promise<void> {
	const scores = await readImportanceResult(scoresPath);
	const file = Bun.file(join(dir, "flows.json"));
	if (scores?.status !== "ready" || !(await file.exists())) return;
	const saved = FlowsFileSchema.pick({ revision: true }).safeParse(
		await file.json().catch(() => null),
	);
	// Flows that were out of date before this sync have their scores already.
	if (saved.success && isSameRevision(saved.data.revision, scores.revision))
		await writeImportanceResult(join(dir, SCORES), scores);
}

/** The saved flows of one review. Only this file touches their folder. */
export class FlowsStore {
	/** No write uses old data. */
	private readonly inOrder = createQueue();
	/** True from the moment that saved flows were not readable, until the next save. */
	wasRejected = false;

	constructor(private readonly dir: string) {}

	/** The scores that `keepScores` kept for the revision of the saved flows. */
	async oldScores(
		revision: FlowsFile["revision"],
	): Promise<ImportanceFile[] | null> {
		const scores = await readImportanceResult(join(this.dir, SCORES));
		return scores && isSameRevision(scores.revision, revision)
			? scores.files
			: null;
	}

	/** The folder for the messages of a build. Those of the last build go away. */
	async startRun(buildId: string): Promise<string> {
		await rm(join(this.dir, "runs"), { recursive: true, force: true });
		const runDir = join(this.dir, "runs", buildId);
		await mkdir(runDir, { recursive: true });
		return runDir;
	}

	hasSaved(): Promise<boolean> {
		return Bun.file(join(this.dir, "flows.json")).exists();
	}

	read(): Promise<SavedFlows | null> {
		return this.inOrder(() => this.readNow());
	}

	/** After an abort, the old flows stay. */
	save({ file, diff }: SavedFlows, signal: AbortSignal): Promise<void> {
		return this.inOrder(async () => {
			await mkdir(this.dir, { recursive: true });
			const diffName = `diff-${file.buildId}.json`;
			await this.write(diffName, diff);
			if (signal.aborted) {
				await rm(join(this.dir, diffName), { force: true });
				signal.throwIfAborted();
			}
			await this.write("flows.json", file);
			this.wasRejected = false;
			for (const name of await readdir(this.dir))
				if (
					name === SCORES ||
					(/^diff-.*\.json$/.test(name) && name !== diffName)
				)
					await rm(join(this.dir, name), { force: true });
		});
	}

	/** Null when the saved flows are of another build. */
	changeViewed(
		buildId: string,
		change: (viewed: FlowsContent["viewed"]) => FlowsContent["viewed"],
	): Promise<SavedFlows | null> {
		return this.inOrder(async () => {
			const saved = await this.readNow();
			if (saved?.file.buildId !== buildId) return null;
			const file = {
				...saved.file,
				viewed: change(saved.file.viewed),
				// The user knows it, and starts again.
				lostMarks: false,
			};
			await this.write("flows.json", file);
			return { ...saved, file };
		});
	}

	private async readNow(): Promise<SavedFlows | null> {
		const path = join(this.dir, "flows.json");
		if (!(await Bun.file(path).exists())) return null;
		try {
			const file = FlowsFileSchema.parse(await Bun.file(path).json());
			const diff = await Bun.file(
				join(this.dir, `diff-${file.buildId}.json`),
			).json();
			return { file, diff };
		} catch (error) {
			// Another version wrote it, or it is broken. The user can make new flows.
			const archivedPath = `${path}.rejected-${Date.now()}`;
			logger.warn("review.flows.rejected", {
				path,
				archivedPath,
				reason: error instanceof Error ? error.message : String(error),
			});
			await rename(path, archivedPath);
			this.wasRejected = true;
			return null;
		}
	}

	private async write(name: string, value: unknown): Promise<void> {
		const path = join(this.dir, name);
		const temporary = `${path}.tmp`;
		await Bun.write(temporary, JSON.stringify(value));
		await rename(temporary, path);
	}
}
