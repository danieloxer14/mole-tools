import type {
	DiffHunk,
	DiffLine,
	ParsedFileDiff,
} from "../../../../shared/diff-parse";
import type { CodePlace } from "../../flows/schema";
import { filePath, type StepFile } from "../../flows/step-lines";

const CARD_LINES = 4;

/** Some lines of one part of a step. */
export interface CodeExcerpt {
	file: ParsedFileDiff;
	/** The part that has the lines. */
	part: DiffHunk;
	lines: readonly DiffLine[];
	/** How many characters of indentation all lines share. */
	indent: number;
}

/** Finds the first of the places that the step shows. */
export function findPlace(
	files: readonly StepFile[],
	places: readonly CodePlace[],
): { file: ParsedFileDiff; part: DiffHunk; index: number } | null {
	for (const { path, line } of places)
		for (const { file, parts } of files) {
			if (filePath(file) !== path) continue;
			for (const part of parts) {
				const index = part.lines.findIndex(({ newLine }) => newLine === line);
				if (index >= 0) return { file, part, index };
			}
		}
	return null;
}

/** The code for a card. It starts at the first of the places that the step shows. */
export function cardCode(
	files: readonly StepFile[],
	places: readonly CodePlace[],
): CodeExcerpt | null {
	const found = findPlace(files, places);
	if (!found) return null;
	const { file, part, index } = found;
	const some = part.lines.slice(index, index + CARD_LINES);
	const hasText = ({ text }: DiffLine) => text.trim() !== "";
	const lines = some.slice(0, some.findLastIndex(hasText) + 1);
	const indents = lines
		.filter(hasText)
		.map(({ text }) => text.length - text.trimStart().length);
	return { file, part, lines, indent: Math.min(...indents, Infinity) };
}
