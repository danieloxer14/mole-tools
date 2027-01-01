import type { DiffHunk, ParsedFileDiff } from "../../../../shared/diff-parse";
import {
	type CodeLink,
	type FlowStep,
	isTestPath,
	type LineRange,
} from "../schema";
import { filePath, stepFiles } from "../step-lines";
import {
	MAX_BATCH_FILES,
	MAX_BATCH_LINES,
	MAX_BATCH_STEPS,
	MAX_FILE_BYTES,
	MAX_STEP_CALLS,
	MAX_STEP_LINES,
} from "./limits";
import { codeSize, isLarge } from "./message";
import { flowLimit } from "./plan";

/** What the agent reads, and how much of it in one message. */

/** The part of a batch that this code takes. A file with few lines can still be large. */
const shareOf = (hunks: readonly DiffHunk[], maxLines: number) =>
	Math.max(
		hunks.reduce((sum, { lines }) => sum + lines.length, 0) / maxLines,
		codeSize(hunks) / MAX_FILE_BYTES,
	);

/** Fills a batch until it has `maxCount` items or the whole size of 1. */
function batchesOf<Item>(
	items: readonly Item[],
	sizeOf: (item: Item) => number,
	maxCount: number,
): Item[][] {
	const batches: Item[][] = [];
	let used = 0;
	for (const item of items) {
		const size = sizeOf(item);
		const batch = batches.at(-1);
		if (batch && batch.length < maxCount && used + size <= 1) {
			batch.push(item);
			used += size;
		} else {
			batches.push([item]);
			used = size;
		}
	}
	return batches;
}

/** `a/__tests__/b.test.ts` and `a/b.module.css` sort beside `a/b.ts`. */
function sortKey(path: string): string {
	const plain = path.replace(/(^|\/)__tests__\//, "$1");
	const [name = ""] = (plain.split("/").at(-1) ?? "").split(".");
	const folder = plain.slice(0, plain.lastIndexOf("/") + 1);
	return `${folder}${name}\0${isTestPath(path) ? 1 : 0}\0${path}`;
}

/**
 * The files for each call about steps. Files of one folder stay together, and a test stays
 * with its code. Files that are too large are in none.
 */
export function fileBatches(
	files: readonly ParsedFileDiff[],
): ParsedFileDiff[][] {
	const sorted = files
		.filter((file) => file.hunks.length > 0 && !isLarge(file))
		.map((file) => ({ file, key: sortKey(filePath(file)) }))
		.toSorted((a, b) => (a.key < b.key ? -1 : 1))
		.map(({ file }) => file);
	return batchesOf(
		sorted,
		({ hunks }) => shareOf(hunks, MAX_BATCH_LINES),
		MAX_BATCH_FILES,
	);
}

/** Steps in their order, a few for each call. */
export function stepBatches<Step extends Pick<FlowStep, "ranges">>(
	steps: readonly Step[],
	diff: readonly ParsedFileDiff[],
): Step[][] {
	const hunksOf = (step: Step) =>
		stepFiles(step, diff).flatMap(({ file, parts }) =>
			isLarge(file) ? [] : parts,
		);
	return batchesOf(
		steps,
		(step) => shareOf(hunksOf(step), MAX_STEP_LINES),
		MAX_BATCH_STEPS,
	);
}

/**
 * Measured on earlier builds: texts need as many calls as steps, and flows up to their limit. The
 * agent answers two times about the tests, and looks one time for what no flow shows.
 */
export function expectedCalls(diff: readonly ParsedFileDiff[]): number {
	if (!diff.some(({ hunks }) => hunks.length > 0)) return 0;
	const batches = Math.min(fileBatches(diff).length, MAX_STEP_CALLS);
	const tests = fileBatches(
		diff.filter((file) => isTestPath(filePath(file))),
	).length;
	return 2 + 2 * batches + Math.min(flowLimit(diff), 2 * batches) + 2 * tests;
}

export function renderStepList(steps: readonly FlowStep[]): string {
	return [
		"# All steps",
		...steps.map(
			({ id, title, ranges }) =>
				`- ${id} ${title} (${[...new Set(ranges.map(({ path }) => path))].join(", ")})`,
		),
	].join("\n");
}

/** The links between the given steps. */
export function renderLinks(
	links: readonly CodeLink[],
	steps: readonly FlowStep[],
): string {
	const ids = new Set(steps.map(({ id }) => id));
	const lines = links
		.filter(({ from, to }) => ids.has(from) && ids.has(to))
		.map(
			({ from, to, kind, proof }) =>
				`- ${from} ${kind} ${to}: ${proof.name}, ${proof.from.path}:${proof.from.line}`,
		);
	return [
		"# Links that the app found in the code",
		lines.join("\n") || "None.",
	].join("\n\n");
}

export const renderRange = ({ path, side, startLine, endLine }: LineRange) =>
	`${path}, ${side} lines ${startLine}-${endLine}`;
