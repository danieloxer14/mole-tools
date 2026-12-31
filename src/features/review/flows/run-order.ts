import type { CodeBlock, CodePlace } from "./schema";

/** True when the first line always runs before the second one, or is the same line. */
export type RunsBefore = (
	first: CodePlace,
	second: CodePlace,
) => boolean | null;

/**
 * Says in which order two lines of the final code run. Null when the lines do not say it:
 * they are in two functions, in one loop, or in code that runs again.
 */
export function createOrderReader(blocks: readonly CodeBlock[]): RunsBefore {
	const byPath = Map.groupBy(blocks, ({ path }) => path);
	/** From the inside to the outside. */
	const blocksAt = ({ path, line }: CodePlace) =>
		(byPath.get(path) ?? [])
			.filter(({ startLine, endLine }) => startLine <= line && line <= endLine)
			.toSorted((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));
	return (first, second) => {
		const around = blocksAt(first);
		const other = blocksAt(second);
		const run = around.find(({ kind }) => kind === "function");
		if (!run || run.runsAgain) return null;
		if (run !== other.find(({ kind }) => kind === "function")) return null;
		const isInLoop = around.some(
			(block) =>
				block.kind === "loop" &&
				block.startLine > run.startLine &&
				other.includes(block),
		);
		return isInLoop ? null : first.line <= second.line;
	};
}
