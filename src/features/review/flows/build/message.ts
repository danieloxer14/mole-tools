import type {
	DiffHunk,
	DiffLine,
	ParsedFileDiff,
} from "../../../../shared/diff-parse";
import {
	type MergeRequestInput,
	renderMergeRequestInput,
} from "../../importance";
import type { FlowStep } from "../schema";
import {
	type ChangedLine,
	changedLineOf,
	filePath,
	hasLine,
	stepFiles,
} from "../step-lines";
import {
	MAX_FILE_BYTES,
	MAX_FILE_LINES,
	MAX_LINE_LENGTH,
	MAX_MESSAGE_BYTES,
} from "./limits";
import { CUT_SIGN } from "./rules";

/** The input of one question. It never has more than the limit of a message. */

/** The task and the path of the output file come after the input. */
const MAX_INPUT_BYTES = MAX_MESSAGE_BYTES - 4000;

/** How much of the code shows: all lines, only the changed ones, or only the file. */
type Detail = "all" | "changes" | "name";
export type Code = (detail: Detail) => string;

/** How large some code is in a message. Almost all code has one byte for each letter. */
export const codeSize = (hunks: readonly DiffHunk[]): number =>
	hunks.reduce(
		(sum, { lines }) =>
			lines.reduce(
				(size, { text }) => size + Math.min(text.length, MAX_LINE_LENGTH) + 8,
				sum,
			),
		0,
	);

/** The agent does not get the code of this file. */
export const isLarge = ({
	insertions,
	deletions,
	hunks,
}: ParsedFileDiff): boolean =>
	insertions + deletions > MAX_FILE_LINES || codeSize(hunks) > MAX_FILE_BYTES;

/** A message has only the new path of a renamed file, also for its deleted lines. */
export function hasShownLine(
	step: Pick<FlowStep, "ranges">,
	place: ChangedLine,
	diff: readonly ParsedFileDiff[],
): boolean {
	const file = diff.find((each) => filePath(each) === place.path);
	const path = (place.side === "old" && file?.oldPath) || place.path;
	return hasLine(step, { ...place, path });
}

/** One number for each line: the old one for a deleted line, and else the new one. */
function renderHunk(
	{ header, lines }: DiffHunk,
	detail: Detail,
	isOwn: (line: DiffLine) => boolean,
): string {
	return [
		header,
		...lines.flatMap((each) => {
			const { kind, oldLine, newLine, text } = each;
			const isChange = kind !== "context" && isOwn(each);
			// A change of another step is not one of this step, and a deleted line is not there now.
			if (!isChange && (detail !== "all" || kind === "del")) return [];
			const mark = !isChange ? " " : kind === "add" ? "+" : "-";
			const line =
				text.length > MAX_LINE_LENGTH
					? `${text.slice(0, MAX_LINE_LENGTH)} ${CUT_SIGN}`
					: text;
			return `${mark} ${newLine ?? oldLine} ${line}`;
		}),
	].join("\n");
}

export function fileCode(
	file: ParsedFileDiff,
	hunks: readonly DiffHunk[] = file.hunks,
	isOwn: (line: DiffLine) => boolean = () => true,
): Code {
	return (detail) =>
		[
			`## ${filePath(file)} (${file.status})`,
			...(detail === "name" || isLarge(file)
				? [
						`The app does not show these ${file.insertions + file.deletions} changed lines, because they are too many. Read the file in the worktree when you need it.`,
					]
				: hunks.map((hunk) => renderHunk(hunk, detail, isOwn))),
		].join("\n");
}

/** The code of a step: its own lines, with some around them. */
export function stepCode(
	step: Pick<FlowStep, "id" | "title" | "ranges">,
	diff: readonly ParsedFileDiff[],
): Code {
	const files = stepFiles(step, diff).map(({ file, parts }) =>
		fileCode(file, parts, (line) => {
			const place = changedLineOf(file, line);
			return place !== null && hasLine(step, place);
		}),
	);
	return (detail) =>
		[`# ${step.id} ${step.title}`, ...files.map((code) => code(detail))].join(
			"\n\n",
		);
}

/**
 * The input, with less code when it is too large: first without the unchanged lines, and
 * then the largest parts only by name.
 */
export function renderMessage(
	pullRequest: MergeRequestInput,
	sections: readonly (string | Code)[],
): string {
	const render = (detailOf: (code: Code) => Detail) =>
		renderMergeRequestInput(
			pullRequest,
			sections.map((section) =>
				typeof section === "string" ? section : section(detailOf(section)),
			),
		);
	const full = render(() => "all");
	if (Buffer.byteLength(full) <= MAX_INPUT_BYTES) return full;
	let over = Buffer.byteLength(render(() => "changes")) - MAX_INPUT_BYTES;
	const named = new Set<Code>();
	const bySize = sections
		.filter((section) => typeof section !== "string")
		.map((code) => ({
			code,
			saves:
				Buffer.byteLength(code("changes")) - Buffer.byteLength(code("name")),
		}))
		.toSorted((a, b) => b.saves - a.saves);
	for (const { code, saves } of bySize) {
		if (over <= 0) break;
		named.add(code);
		over -= saves;
	}
	return cut(render((code) => (named.has(code) ? "name" : "changes")));
}

/** Thousands of steps or names can be too much on their own. */
function cut(message: string): string {
	const bytes = Buffer.from(message);
	if (bytes.length <= MAX_INPUT_BYTES) return message;
	const end = `\n${CUT_SIGN}`;
	const text = bytes.toString("utf8", 0, MAX_INPUT_BYTES - end.length);
	// The last line is not complete.
	return `${text.slice(0, text.lastIndexOf("\n"))}${end}`;
}
