import type { ParsedFileDiff } from "../../../shared/diff-parse";
import { type FlowStep, isTestPath, isTestStep } from "../flows/schema";
import { changedLineOf, filePath, hasLine } from "../flows/step-lines";
import type { ImportanceFile, ImportanceScore } from "../importance";

/** The size and the importance of code. Each event about code gets them from here. */

type Side = "new" | "old";
type Score = ImportanceScore | null;
/** A file has its new name on both sides. */
export type CodeRange = readonly [
	file: string,
	side: Side,
	startLine: number,
	endLine: number,
	score: Score,
];
type FileState = "done" | "opened" | "swept";
export type LayerFile = readonly [
	file: string,
	state: FileState,
	changedLines: number,
	importance: Score,
];

interface Line {
	side: Side;
	line: number;
	score: Score;
	/** The name of the file on this side. */
	path: string;
}

/** High and Critical. */
const IMPORTANT = 4;
const isImportant = ({ score }: Pick<Line, "score">) =>
	score !== null && score >= IMPORTANT;
const keyOf = (file: string, { side, line }: Pick<Line, "side" | "line">) =>
	`${side}\0${file}\0${line}`;
const highest = (scores: readonly Score[]): Score =>
	scores.reduce<Score>(
		(best, score) => (score !== null && score > (best ?? 0) ? score : best),
		null,
	);

/** The changed lines of one revision, and their scores when they are ready. */
export class DiffFacts {
	private readonly linesByFile = new Map<string, readonly Line[]>();

	constructor(
		readonly diff: readonly ParsedFileDiff[],
		/** Files that `diff.ignore` hides have no lines here. */
		private readonly isIgnored: (path: string) => boolean,
		readonly scores: readonly ImportanceFile[] | null,
	) {}

	size() {
		const shown = this.files();
		const ignored = this.diff.filter((file) => this.isIgnored(filePath(file)));
		const count = (files: readonly string[]) =>
			files.reduce((sum, file) => sum + this.lines(file).length, 0);
		return {
			changed_lines: count(shown),
			changed_files: shown.length,
			test_lines: count(shown.filter(isTestPath)),
			ignored_files: ignored.length,
			ignored_lines: ignored.reduce(
				(sum, { insertions, deletions }) => sum + insertions + deletions,
				0,
			),
		};
	}

	/** The changed files that are not ignored. */
	files(): string[] {
		return this.diff.map(filePath).filter((file) => !this.isIgnored(file));
	}

	file(path: string) {
		return {
			file: path,
			...about(this.lines(path).map((line) => [path, line])),
		};
	}

	step(step: FlowStep) {
		const files = this.diff
			.filter(
				(file) =>
					step.files.some(({ path }) => path === filePath(file)) ||
					step.ranges.some(
						({ path, side }) =>
							path === (side === "new" ? file.newPath : file.oldPath),
					),
			)
			.map(filePath);
		const lines = files.flatMap((file) =>
			this.lines(file)
				.filter(({ path, side, line }) => hasLine(step, { path, side, line }))
				.map((line) => [file, line] as const),
		);
		return {
			file: files[0] ?? null,
			files,
			is_test: isTestStep(step),
			...about(lines),
		};
	}

	/** How many changed lines each score has. 0 is for lines with no score. */
	linesByScore(
		files: readonly string[] = this.files(),
	): Record<ImportanceScore | 0, number> {
		const counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
		for (const file of files)
			for (const { score } of this.lines(file)) counts[score ?? 0]++;
		return counts;
	}

	/** The importance of a layer, by what the user did with its files. */
	layer(files: readonly LayerFile[]) {
		const important = { done: 0, opened: 0, swept: 0 };
		const layerFiles = files.map(([file, state]): LayerFile => {
			const lines = this.lines(file);
			important[state] += lines.filter(isImportant).length;
			return [
				file,
				state,
				lines.length,
				highest(lines.map(({ score }) => score)),
			];
		});
		const known = this.scores !== null;
		return {
			changed_lines: layerFiles.reduce((sum, [, , lines]) => sum + lines, 0),
			important_lines: known
				? important.done + important.opened + important.swept
				: null,
			important_lines_done: known ? important.done : null,
			important_lines_opened: known ? important.opened : null,
			important_lines_swept: known ? important.swept : null,
			layer_files: layerFiles,
		};
	}

	/** How many important lines there are, and how many of them are in these ranges. */
	important(opened: readonly CodeRange[], done: readonly CodeRange[]) {
		if (this.scores === null)
			return {
				important_lines: null,
				important_lines_opened: null,
				important_lines_done: null,
			};
		const openedLines = linesIn(opened);
		const doneLines = linesIn(done);
		const keys = this.files().flatMap((file) =>
			this.lines(file)
				.filter(isImportant)
				.map((line) => keyOf(file, line)),
		);
		return {
			important_lines: keys.length,
			important_lines_opened: keys.filter((key) => openedLines.has(key)).length,
			important_lines_done: keys.filter((key) => doneLines.has(key)).length,
		};
	}

	/** The same lines, with the scores of now. */
	withScores(ranges: readonly CodeRange[]) {
		const wanted = linesIn(ranges);
		return about(
			[...new Set(ranges.map(([file]) => file))].flatMap((file) =>
				this.lines(file)
					.filter((line) => wanted.has(keyOf(file, line)))
					.map((line) => [file, line] as const),
			),
		);
	}

	/** The highest score on some lines. They can be unchanged. */
	scoreOf(path: string, side: Side, startLine: number, endLine: number): Score {
		const file =
			side === "old" ? this.diff.find(({ oldPath }) => oldPath === path) : null;
		const name = file ? filePath(file) : path;
		return highest(
			(this.scores ?? [])
				.filter((scored) => scored.path === name)
				.flatMap(({ spans }) => spans)
				.filter(
					(span) =>
						span.side === side &&
						span.startLine <= endLine &&
						startLine <= span.endLine,
				)
				.map(({ score }) => score),
		);
	}

	private lines(path: string): readonly Line[] {
		const known = this.linesByFile.get(path);
		if (known) return known;
		const file = this.diff.find((each) => filePath(each) === path);
		const spans = (this.scores ?? [])
			.filter((scored) => scored.path === path)
			.flatMap((scored) => scored.spans);
		const lines =
			!file || this.isIgnored(path)
				? []
				: file.hunks.flatMap((hunk) =>
						hunk.lines.flatMap((each): Line[] => {
							const place = changedLineOf(file, each);
							if (!place) return [];
							const { side, line } = place;
							const score = highest(
								spans
									.filter(
										(span) =>
											span.side === side &&
											span.startLine <= line &&
											line <= span.endLine,
									)
									.map((span) => span.score),
							);
							return [{ ...place, score }];
						}),
					);
		this.linesByFile.set(path, lines);
		return lines;
	}
}

const linesIn = (ranges: readonly CodeRange[]): ReadonlySet<string> =>
	new Set(
		ranges.flatMap(([file, side, startLine, endLine]) =>
			Array.from({ length: endLine - startLine + 1 }, (_, index) =>
				keyOf(file, { side, line: startLine + index }),
			),
		),
	);

/** If all these lines are in the code that was shown. A file with no lines has only a name. */
export function wasShownIn(opened: {
	files: ReadonlySet<string>;
	ranges: readonly CodeRange[];
}): (code: {
	files: readonly string[];
	ranges: readonly CodeRange[];
}) => boolean {
	const shown = linesIn(opened.ranges);
	return ({ files, ranges }) =>
		ranges.length === 0
			? files.every((file) => opened.files.has(file))
			: [...linesIn(ranges)].every((line) => shown.has(line));
}

function about(lines: readonly (readonly [file: string, line: Line])[]) {
	const ranges: [string, Side, number, number, Score][] = [];
	// The old lines and the new ones of a change are each in order, but they are mixed.
	for (const wanted of ["old", "new"] as const)
		for (const [file, { side, line, score }] of lines) {
			if (side !== wanted) continue;
			const last = ranges.at(-1);
			if (
				last?.[0] === file &&
				last[1] === side &&
				last[3] + 1 === line &&
				last[4] === score
			)
				last[3] = line;
			else ranges.push([file, side, line, line, score]);
		}
	return {
		changed_lines: lines.length,
		importance: highest(lines.map(([, { score }]) => score)),
		ranges,
	};
}
