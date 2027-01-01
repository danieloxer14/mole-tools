import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import {
	type CodeLink,
	type FlowStep,
	isTestPath,
	type LineRange,
} from "../schema";
import { filePath, stepFiles } from "../step-lines";
import { MAX_FLOWS, MAX_LINE_LENGTH } from "./limits";
import { CUT_SIGN } from "./rules";

/** What the agent reads, and how much of it in one message. */

const MAX_FILES = 8;
/** The time of a call follows its number of steps, and the slowest call decides. */
const MAX_LINES = 300;
/** For a call that writes about steps that exist. */
const MAX_STEPS = 12;
const MAX_STEP_LINES = 500;

type DiffCode = Pick<ParsedFileDiff, "hunks">;
const lineCount = ({ hunks }: DiffCode) =>
	hunks.reduce((sum, { lines }) => sum + lines.length, 0);

/** Fills a batch until one of its two limits. */
function batchesOf<Item>(
	items: readonly Item[],
	sizeOf: (item: Item) => number,
	{ count, size: maxSize }: { count: number; size: number },
): Item[][] {
	const batches: Item[][] = [];
	let used = 0;
	for (const item of items) {
		const size = sizeOf(item);
		const batch = batches.at(-1);
		if (batch && batch.length < count && used + size <= maxSize) {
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

/** Files of one folder stay together, and a test stays with its code. */
export function fileBatches(
	files: readonly ParsedFileDiff[],
): ParsedFileDiff[][] {
	const sorted = files
		.filter(({ hunks }) => hunks.length > 0)
		.map((file) => ({ file, key: sortKey(filePath(file)) }))
		.toSorted((a, b) => (a.key < b.key ? -1 : 1))
		.map(({ file }) => file);
	return batchesOf(sorted, lineCount, { count: MAX_FILES, size: MAX_LINES });
}

/** Steps in their order, a few for each call. */
export function stepBatches<Step extends Pick<FlowStep, "ranges">>(
	steps: readonly Step[],
	diff: readonly ParsedFileDiff[],
): Step[][] {
	const sizeOf = (step: Step) =>
		stepFiles(step, diff).reduce(
			(sum, { parts }) => sum + lineCount({ hunks: parts }),
			0,
		);
	return batchesOf(steps, sizeOf, { count: MAX_STEPS, size: MAX_STEP_LINES });
}

/**
 * Measured on earlier builds: texts need as many calls as steps, and flows up to their limit. The
 * agent answers two times about the tests, and looks one time for what no flow shows.
 */
export function expectedCalls(diff: readonly ParsedFileDiff[]): number {
	const batches = fileBatches(diff).length;
	const tests = fileBatches(
		diff.filter((file) => isTestPath(filePath(file))),
	).length;
	return batches === 0
		? 0
		: 2 + 2 * batches + Math.min(MAX_FLOWS, 2 * batches) + 2 * tests;
}

/** One number for each line: the old one for a deleted line, and else the new one. */
export function renderCode(
	file: ParsedFileDiff,
	hunks: ParsedFileDiff["hunks"] = file.hunks,
): string {
	return [
		`## ${filePath(file)} (${file.status})`,
		...hunks.flatMap(({ header, lines }) => [
			header,
			...lines.map(({ kind, oldLine, newLine, text }) => {
				const mark = kind === "add" ? "+" : kind === "del" ? "-" : " ";
				const shown =
					text.length > MAX_LINE_LENGTH
						? `${text.slice(0, MAX_LINE_LENGTH)} ${CUT_SIGN}`
						: text;
				return `${mark} ${newLine ?? oldLine} ${shown}`;
			}),
		]),
	].join("\n");
}

/** The code of a step: its own lines, with some around them. */
export function renderStep(
	step: Pick<FlowStep, "id" | "title" | "ranges">,
	diff: readonly ParsedFileDiff[],
): string {
	return [
		`# ${step.id} ${step.title}`,
		...stepFiles(step, diff).map(({ file, parts }) => renderCode(file, parts)),
	].join("\n\n");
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
