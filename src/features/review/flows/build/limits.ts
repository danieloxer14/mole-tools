/** How much one build makes, and how much the agent reads and writes. The rules name these too. */

/** Every shown flow is a tab. */
export const MAX_FLOWS = 8;
export const MAX_FLOWS_LARGE_PR = 12;
/** Changed lines of product code that the agent reads. From here on, a PR is large. */
export const LARGE_PR_LINES = 500;
/** A longer flow has stops that only pass something on. */
export const MAX_STOPS = 10;
export const MAX_FLOW_NAME = 40;
/** A generated file can have one line of some megabytes. */
export const MAX_LINE_LENGTH = 2000;

/** A larger file gets one step without AI, and the agent reads it only when it must. */
export const MAX_FILE_LINES = 1000;
export const MAX_FILE_BYTES = 200_000;

/** One call for steps. Its time follows its number of steps, and the slowest call decides. */
export const MAX_BATCH_FILES = 8;
export const MAX_BATCH_LINES = 300;
/** One call that writes about steps that exist. */
export const MAX_BATCH_STEPS = 12;
export const MAX_STEP_LINES = 500;
/** The files of more calls get steps without AI. */
export const MAX_STEP_CALLS = 40;

/** An agent refuses about 1 MB. */
export const MAX_MESSAGE_BYTES = 400_000;
