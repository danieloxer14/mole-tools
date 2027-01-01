import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { PromptAgentName } from "../../../../adapters/prompts/frontmatter";
import { logger } from "../../../../core/logger";
import type { ReviewAgent } from "../../../../ports/review-agent";
import { runAgentFileAttempt } from "../../agent-attempt";
import type { AgentSelection } from "../../agent-selection";
import type { Question } from "./ask";
import type { Answer, Call } from "./build";
import { repairMessage } from "./rules";

/** Measured with Codex. The others start lower, because of the limits of an account. */
const MAX_PARALLEL: Record<PromptAgentName, number> = {
	codex: 16,
	claude: 8,
	omp: 8,
};
/** A longer list does not help the agent. */
const MAX_PROBLEMS = 60;

export interface CallOptions {
	agent: ReviewAgent;
	selection: AgentSelection;
	worktreePath: string;
	/** Every message and answer of the build stays here. */
	runDir: string;
	promptText: string;
	timeoutSeconds: number;
	signal: AbortSignal;
	/**
	 * Good answers, by the hash of the question and all that the agent read. So the same
	 * build again asks only for what failed.
	 */
	answers: Map<string, unknown>;
}

/** Runs calls of the agent, a few at the same time. */
export function createCall(options: CallOptions): Call {
	const { answers, selection } = options;
	const slots = createSlots(MAX_PARALLEL[selection.agent]);
	return async <T>(question: Question<T>): Promise<Answer<T>> => {
		const { name, rules, input, task } = question;
		const key = Bun.hash(
			// Two questions about a test are equal, and need their own answers.
			JSON.stringify([selection, options.promptText, name, rules, input, task]),
		).toString();
		const known = answers.get(key);
		// The same question had the same schema.
		if (known !== undefined) return { ok: true, output: known as T };
		await slots.take(question.isUrgent ?? false);
		try {
			if (options.signal.aborted) return { ok: false, error: "Stopped" };
			const answer = await runCall(options, question);
			if (answer.ok) answers.set(key, answer.output);
			else if (!options.signal.aborted)
				logger.warn("review.flows.call.failed", {
					question: question.name,
					error: answer.error,
				});
			return answer;
		} finally {
			slots.free();
		}
	};
}

/** Lets a few calls run. A waiting call that is urgent goes before the others. */
function createSlots(count: number) {
	let left = count;
	const urgent: (() => void)[] = [];
	const others: (() => void)[] = [];
	return {
		async take(isUrgent: boolean): Promise<void> {
			if (left > 0) left--;
			else
				await new Promise<void>((resolve) =>
					(isUrgent ? urgent : others).push(resolve),
				);
		},
		free(): void {
			const next = urgent.shift() ?? others.shift();
			if (next) next();
			else left++;
		},
	};
}

/** The app checks the answer, and asks once for a correction. */
async function runCall<T>(
	{ agent, ...options }: CallOptions,
	question: Question<T>,
): Promise<Answer<T>> {
	const dir = join(options.runDir, question.name);
	await mkdir(dir, { recursive: true });
	const systemPromptFile = join(dir, "system.md");
	const outputPath = join(dir, "output.json");
	await Bun.write(
		systemPromptFile,
		`${options.promptText.trim()}\n\n${question.rules}`,
	);
	const session = withSession(agent);
	const attempt = async (message: string, file: string) => {
		await Bun.write(join(dir, file), message);
		const result = await runAgentFileAttempt({
			agent: session,
			cwd: options.worktreePath,
			systemPromptFile,
			message,
			writeDir: dir,
			outputPath,
			timeoutSeconds: options.timeoutSeconds,
			signal: options.signal,
			label: "Flows",
			schema: question.schema,
		});
		const problems = result.ok
			? question.findProblems(result.doc)
			: [result.error];
		return { result, problems };
	};

	// Agents cut long tool output, so an agent would not see all of an input file.
	const first = await attempt(
		`${question.input}\n\n# YOUR TASK\n\nOutput file: ${outputPath}\n\n${question.task} Then write the JSON to the output file.`,
		"message.md",
	);
	let used = first;
	const canRepair = first.result.ok || first.result.kind === "output";
	if (canRepair && first.problems.length > 0) {
		// The next attempt deletes the output file.
		const written = Bun.file(outputPath);
		if (await written.exists())
			await Bun.write(join(dir, "previous.json"), written);
		const second = await attempt(
			repairMessage(outputPath, first.problems.slice(0, MAX_PROBLEMS)),
			"correction.md",
		);
		if (
			second.result.ok &&
			(!first.result.ok || second.problems.length <= first.problems.length)
		)
			used = second;
	}
	const { result } = used;
	return result.ok
		? { ok: true, output: result.doc }
		: { ok: false, error: result.error };
}

/** The second turn goes on in the session of the first one, so it knows the input. */
function withSession(agent: ReviewAgent): ReviewAgent {
	let sessionId: string | undefined;
	return {
		preflight: () => agent.preflight(),
		async *run(turn) {
			for await (const event of agent.run({ ...turn, sessionId })) {
				if (event.kind === "session") sessionId = event.sessionId;
				yield event;
			}
		},
	};
}
