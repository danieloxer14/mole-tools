import { z } from "zod";
import type { ParsedFileDiff } from "../../../shared/diff-parse";
import type { ImportanceFile } from "../importance";
import { SummaryPartsSchema } from "../summary-texts";

/**
 * The data of Flows. The live build, the saved file and the page use the same types.
 * The browser uses this file too, so it has no server code.
 */

const LineRangeSchema = z.object({
	path: z.string().min(1),
	side: z.enum(["new", "old"]),
	startLine: z.number().int().positive(),
	endLine: z.number().int().positive(),
});
export type LineRange = z.infer<typeof LineRangeSchema>;

/** A line of the final code. */
export const CodePlaceSchema = z.object({
	path: z.string().min(1),
	line: z.number().int().positive(),
});
export type CodePlace = z.infer<typeof CodePlaceSchema>;

/** A name on a line. The columns start at 0, and the end is not in the name. */
const CodeSpanSchema = CodePlaceSchema.extend({
	startColumn: z.number().int().nonnegative(),
	endColumn: z.number().int().positive(),
});
export type CodeSpan = z.infer<typeof CodeSpanSchema>;

const FlowStepSchema = z.object({
	id: z.string(),
	/**
	 * `agent`: the agent made it. `app`: made without AI. `rest`: "Other changes", for
	 * what no other step has.
	 */
	source: z.enum(["agent", "app", "rest"]),
	title: z.string(),
	/** Null until they are ready, and when nobody wrote them. */
	texts: SummaryPartsSchema.nullable(),
	/** Changed lines of the final diff. No other step has them. */
	ranges: z.array(LineRangeSchema),
	/** Files with no lines to show. Only "Other changes" has them. */
	files: z.array(
		z.object({
			path: z.string(),
			reason: z.enum(["binary", "rename", "ignored", "no-text"]),
		}),
	),
});
export type FlowStep = z.infer<typeof FlowStepSchema>;

const StepLinkKindSchema = z.enum(["calls", "implements", "tests", "uses"]);
export type StepLinkKind = z.infer<typeof StepLinkKindSchema>;

/** Where the final code shows a link. */
const LinkProofSchema = z.object({
	name: z.string(),
	/** The first place that names the other code. */
	from: CodePlaceSchema,
	/** The changed line of the code that it names. */
	to: CodePlaceSchema,
	/** How many places give this link. */
	places: z.number().int().positive(),
	/** The names of these places, for the page to mark. */
	marks: z.array(
		z.object({
			from: CodeSpanSchema,
			/** Where the name is declared. The PR can leave that line unchanged. */
			declared: CodeSpanSchema,
		}),
	),
});

const LinkEndsSchema = z.object({
	from: z.string(),
	to: z.string(),
	kind: StepLinkKindSchema,
});
const CodeLinkSchema = LinkEndsSchema.extend({
	source: z.literal("code"),
	proof: LinkProofSchema,
});
export type CodeLink = z.infer<typeof CodeLinkSchema>;
/** The agent finds only the code that a test checks. */
const AiLinkSchema = LinkEndsSchema.extend({
	kind: z.literal("tests"),
	source: z.literal("ai"),
	/** The line in `to` that the agent named. Null when its answers differ. */
	line: CodePlaceSchema.nullable(),
});
export type AiLink = z.infer<typeof AiLinkSchema>;
const StepLinkSchema = z.discriminatedUnion("source", [
	CodeLinkSchema,
	AiLinkSchema,
]);
export type StepLink = z.infer<typeof StepLinkSchema>;

/** Code that the PR does not change, and that uses code of a step. */
const OutsideUseSchema = z.object({
	step: z.string(),
	from: CodePlaceSchema,
	name: z.string(),
});

/** The code behind a function member of a type, such as an object's method. */
const ImplementationSchema = z.object({
	/** The step that declares the member. */
	step: z.string(),
	name: z.string(),
	member: CodeSpanSchema,
	places: z
		.array(
			z.object({
				path: z.string(),
				startLine: z.number().int().positive(),
				endLine: z.number().int().positive(),
				/** False when it is only the member of another type. */
				isCode: z.boolean(),
			}),
		)
		.min(1),
});

/** A function or a loop, for the order in which its lines run. */
const CodeBlockSchema = z.object({
	path: z.string(),
	kind: z.enum(["function", "loop"]),
	startLine: z.number().int().positive(),
	endLine: z.number().int().positive(),
	/** A component and a hook run again, so a lower line can run before a higher one. */
	runsAgain: z.boolean(),
});
export type CodeBlock = z.infer<typeof CodeBlockSchema>;

/** What the code analysis found. */
export const CodeFactsSchema = z.object({
	links: z.array(CodeLinkSchema),
	outsideUses: z.array(OutsideUseSchema),
	implementations: z.array(ImplementationSchema),
	/** Every function and loop in the changed files. */
	blocks: z.array(CodeBlockSchema),
});
export type CodeFacts = z.infer<typeof CodeFactsSchema>;

const NoAnalysisSchema = z.enum(["no-typescript", "time", "memory", "failed"]);
export type Analysis =
	| { status: "ready"; facts: CodeFacts }
	| { status: "none"; reason: z.infer<typeof NoAnalysisSchema> };

const FlowStopSchema = z.object({
	step: z.string(),
	/** What happens at this stop. */
	note: z.string(),
	/**
	 * The line that leads here from the stop before it, from the agent. It says what
	 * happens next, which is not always a link: the code of this step can be on its own.
	 */
	way: CodePlaceSchema.nullable(),
});
export type FlowStop = z.infer<typeof FlowStopSchema>;

const FlowSchema = z.object({
	id: z.string(),
	name: z.string(),
	/** A step can come back, when the code returns to it. */
	stops: z.array(FlowStopSchema).min(2),
});
export type Flow = z.infer<typeof FlowSchema>;

const LeftOutFlowSchema = z.object({
	/** The name of a planned flow, or a behaviour that has no flow. */
	name: z.string(),
	/**
	 * `gaps`: too many links were not found. `one-step`: one step has all of it.
	 * `same`: another flow has the same stops. `failed`: the agent gave no answer.
	 * `limit`: there is no room for one more flow. `not-found`: the agent said that a flow
	 * shows it, but could not say where.
	 */
	reason: z.enum(["gaps", "one-step", "same", "failed", "limit", "not-found"]),
});
export type LeftOutFlow = z.infer<typeof LeftOutFlowSchema>;

export const CALL_KINDS = [
	"steps",
	"plan",
	"flow",
	"gap",
	"check",
	"tests",
	"texts",
] as const;
export type CallKind = (typeof CALL_KINDS)[number];

const FlowsContentSchema = z.object({
	steps: z.array(FlowStepSchema),
	links: z.array(StepLinkSchema),
	outsideUses: z.array(OutsideUseSchema),
	implementations: z.array(ImplementationSchema),
	/** The most important one is first. */
	flows: z.array(FlowSchema),
	leftOutFlows: z.array(LeftOutFlowSchema),
	/** When the user marked a step as viewed, by its ID. */
	viewed: z.record(z.string(), z.string()),
	notes: z.object({
		/** Null when the analysis worked. */
		noAnalysis: NoAnalysisSchema.nullable(),
		/** How many calls of each kind gave no answer. */
		failedCalls: z.partialRecord(z.enum(CALL_KINDS), z.number()),
	}),
});
export type FlowsContent = z.infer<typeof FlowsContentSchema>;

export const FlowsFileSchema = FlowsContentSchema.extend({
	version: z.literal(1),
	/** The marks of the flows before these are gone, because git lost their commits. */
	lostMarks: z.boolean().default(false),
	buildId: z.string(),
	builtAt: z.string(),
	revision: z.object({ headSha: z.string(), mergeBaseSha: z.string() }),
	prompt: z.object({ preset: z.string(), version: z.number().int() }),
	agent: z.object({
		agent: z.string(),
		model: z.string().nullable(),
		effort: z.string().nullable(),
	}),
});
export type FlowsFile = z.infer<typeof FlowsFileSchema>;

export interface Count {
	done: number;
	total: number;
}
/** How many calls of each kind of work are ready. */
export type BuildProgress = Record<
	"steps" | "flows" | "tests" | "texts",
	Count
>;

export interface BuildFailure {
	/**
	 * `agent`: missing, not signed in, or no answer to any call for steps.
	 * `pr-changed`: a sync moved the review. `bug`: a fault of mole-tools.
	 */
	kind: "agent" | "pr-changed" | "not-saved" | "bug";
	detail: string | null;
}

export type Build =
	| {
			status: "running";
			buildId: string;
			progress: BuildProgress;
			/** Null until the steps and their links are ready. */
			content: FlowsContent | null;
	  }
	| { status: "failed"; failure: BuildFailure };

/** The answer of `GET /api/flows`. */
export interface FlowsSnapshot {
	file: FlowsFile | null;
	/** The final diff of `file`, or else of the running build. */
	diff: ParsedFileDiff[] | null;
	build: Build | null;
	/** Of the work for a new build. */
	size: { changedLines: number; calls: number };
	/** The review is on another revision than `file`. */
	outOfDate: boolean;
	/** The last scores of the revision of `file`, when `file` is out of date. */
	oldScores: ImportanceFile[] | null;
	/** Another version of the Flows prompt is active now. */
	promptChanged: boolean;
	/** The viewed files of the review. A build can add some. */
	viewedFiles: string[];
	/** The saved flows could not be read. */
	wasRejected: boolean;
}

/** The answer of `POST /api/flows/viewed`. */
export interface FlowsViewedResponse {
	viewed: FlowsContent["viewed"];
	viewedFiles: string[];
}

/** Code that only tests need: unit tests, end-to-end tests and their helpers. */
export function isTestPath(path: string): boolean {
	return /(^|\/)(__tests__|e2e|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(
		path,
	);
}

export const isTestStep = ({ ranges }: Pick<FlowStep, "ranges">): boolean =>
	ranges.length > 0 && ranges.every(({ path }) => isTestPath(path));
