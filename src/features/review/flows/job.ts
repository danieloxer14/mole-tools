import type { ParsedFileDiff } from "../../../shared/diff-parse";
import {
	BuildError,
	type BuildInput,
	type BuildTools,
	type BuiltContent,
	buildFlows,
} from "./build/build";
import type {
	Build,
	BuildFailure,
	BuildProgress,
	FlowsContent,
	FlowsFile,
} from "./schema";
import type { SavedFlows } from "./store";

/** What a build needs from the review. */
export interface BuildPlan {
	about: Pick<FlowsFile, "revision" | "prompt" | "agent">;
	input: BuildInput;
	/** Writes the flows. It throws after an abort. */
	save: (saved: SavedFlows, signal: AbortSignal) => Promise<void>;
	/** Throws when the agent is missing or not signed in. */
	prepare: (
		buildId: string,
		signal: AbortSignal,
	) => Promise<Omit<BuildTools, "onChange" | "signal">>;
}

interface Running {
	buildId: string;
	controller: AbortController;
	progress: BuildProgress;
	content: BuiltContent | null;
	viewed: FlowsContent["viewed"];
	diff: readonly ParsedFileDiff[];
	revision: FlowsFile["revision"];
}

/** The one build of a review. It lives in memory, and ends with the server. */
export class FlowsJob {
	private running: Running | null = null;
	private failure: BuildFailure | null = null;
	private changed = Promise.withResolvers<void>();

	get isRunning(): boolean {
		return this.running !== null;
	}

	get build(): Build | null {
		if (this.failure) return { status: "failed", failure: this.failure };
		if (!this.running) return null;
		const { buildId, progress, content, viewed } = this.running;
		return {
			status: "running",
			buildId,
			progress,
			content: content && { ...content, viewed },
		};
	}

	/** The final diff of the running build. */
	get diff(): readonly ParsedFileDiff[] | null {
		return this.running?.diff ?? null;
	}

	/** A second start joins the running build. */
	start(plan: BuildPlan): void {
		if (this.running) return;
		const running: Running = {
			buildId: crypto.randomUUID(),
			controller: new AbortController(),
			progress: {
				steps: { done: 0, total: 0 },
				flows: { done: 0, total: 0 },
				tests: { done: 0, total: 0 },
				texts: { done: 0, total: 0 },
			},
			content: null,
			viewed: {},
			diff: plan.input.diff,
			revision: plan.about.revision,
		};
		this.running = running;
		this.failure = null;
		this.tell();
		void this.run(running, plan);
	}

	/** Ends all agents, or forgets a failed build. With a reason, the build failed. */
	stop(failure: BuildFailure | null = null): void {
		if (!this.running && failure) return;
		this.running?.controller.abort();
		this.end(failure);
	}

	/** Gives the state now, and then each new state, until no build runs. */
	async *watch(): AsyncGenerator<Build | null> {
		for (;;) {
			const { promise } = this.changed;
			const { build } = this;
			yield build;
			if (build?.status !== "running") return;
			await promise;
		}
	}

	/** Null when this build does not run, or has no steps yet. */
	changeViewed(
		buildId: string,
		change: (viewed: FlowsContent["viewed"]) => FlowsContent["viewed"],
	): {
		file: FlowsContent & Pick<FlowsFile, "revision">;
		diff: readonly ParsedFileDiff[];
	} | null {
		const { running } = this;
		if (running?.buildId !== buildId || !running.content) return null;
		running.viewed = change(running.viewed);
		this.tell();
		const { content, viewed, revision, diff } = running;
		return { file: { ...content, viewed, revision }, diff };
	}

	private async run(running: Running, plan: BuildPlan): Promise<void> {
		const { controller, buildId } = running;
		const { signal } = controller;
		try {
			const tools = await plan
				.prepare(buildId, signal)
				.catch((error: unknown) => {
					throw new BuildError({ kind: "agent", detail: messageOf(error) });
				});
			signal.throwIfAborted();
			const content = await buildFlows(plan.input, {
				...tools,
				signal,
				onChange: (next, progress) => {
					if (signal.aborted) return;
					running.content = next;
					running.progress = progress;
					this.tell();
				},
			});
			await this.saveContent(running, content, plan);
			if (!signal.aborted) this.end(null);
		} catch (error) {
			// `stop` has given the reason already.
			if (signal.aborted) return;
			// The calls that still run are of no use.
			controller.abort();
			this.end(
				error instanceof BuildError
					? error.failure
					: { kind: "bug", detail: messageOf(error) },
			);
		}
	}

	private async saveContent(
		running: Running,
		content: BuiltContent,
		{ about, save }: BuildPlan,
	): Promise<void> {
		const { buildId, diff, controller } = running;
		let viewed: FlowsContent["viewed"];
		try {
			do {
				viewed = running.viewed;
				await save(
					{
						diff: [...diff],
						file: {
							...content,
							...about,
							viewed,
							version: 1,
							lostMarks: false,
							buildId,
							builtAt: new Date().toISOString(),
						},
					},
					controller.signal,
				);
				// The user can mark a step while the file is written.
			} while (viewed !== running.viewed);
		} catch (error) {
			throw new BuildError({ kind: "not-saved", detail: messageOf(error) });
		}
	}

	private end(failure: BuildFailure | null): void {
		this.running = null;
		this.failure = failure;
		this.tell();
	}

	private tell(): void {
		const { resolve } = this.changed;
		this.changed = Promise.withResolvers();
		resolve();
	}
}

const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);
