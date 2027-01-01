import { z } from "zod";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import type { AgentOutputSchema } from "../../agent-attempt";
import type { MergeRequestInput } from "../../importance";
import type { CallKind } from "../schema";

/** One question for the agent. */
export interface Question<T> {
	/** Names the folder with the message and the answer. */
	name: string;
	kind: CallKind;
	/** The fixed rules, after the prompt of the user. */
	rules: string;
	input: string;
	/** What to do with the input. */
	task: string;
	schema: AgentOutputSchema<T>;
	findProblems: (output: T) => string[];
	/** Other calls need its answer, or the reviewer reads it first. */
	isUrgent?: boolean;
}

/** Null when no attempt gave a usable answer. */
export type Ask = <T>(question: Question<T>) => Promise<T | null>;

/** What each kind of work reads. */
export interface BuildSource {
	pullRequest: MergeRequestInput;
	/** The final diff, without ignored files. */
	diff: readonly ParsedFileDiff[];
}

/** One line of text for the reviewer. */
export const text = z
	.string()
	.transform((value) => value.replace(/\s+/g, " ").trim())
	.pipe(z.string().min(1));

/** A text that is too long is not a reason to lose an answer. */
export function clip(value: string, max: number): string {
	return value.length <= max
		? value
		: `${value.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
}
