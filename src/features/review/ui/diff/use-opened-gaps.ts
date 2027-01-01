import { useState } from "react";
import {
	CONTEXT_CHUNK_SIZE,
	type ContextGap,
	gapLineCount,
} from "../../../../shared/diff-context";

export interface OpenedGaps {
	openedIn: (gap: ContextGap) => number;
	/** Shows the next lines of a gap at the edge of the diff, or all between two hunks. */
	open: (gap: ContextGap) => void;
	openAll: (gap: ContextGap) => void;
	close: (gap: ContextGap) => void;
}

/** A part that comes in above changes the number of a gap, but not its place. */
const keyOf = ({ position, oldStart, oldEnd, newStart, newEnd }: ContextGap) =>
	position === "head"
		? `head ${oldEnd} ${newEnd}`
		: `${position} ${oldStart} ${newStart}`;

/** How many lines of each gap show. In the whole file view, all of them do. */
export function useOpenedGaps(wholeFile: boolean): OpenedGaps {
	const [counts, setCounts] = useState<Readonly<Record<string, number>>>({});
	const [wasWholeFile, setWasWholeFile] = useState(wholeFile);
	if (wasWholeFile !== wholeFile) {
		setWasWholeFile(wholeFile);
		// Back from the whole file, the user sees only the diff.
		setCounts({});
	}
	const openedIn = (gap: ContextGap) =>
		wholeFile ? gapLineCount(gap) : (counts[keyOf(gap)] ?? 0);
	const set = (gap: ContextGap, count: number) =>
		setCounts((all) => ({
			...all,
			[keyOf(gap)]: Math.min(count, gapLineCount(gap)),
		}));
	return {
		openedIn,
		open: (gap) =>
			set(
				gap,
				gap.position === "between"
					? gapLineCount(gap)
					: openedIn(gap) + CONTEXT_CHUNK_SIZE,
			),
		openAll: (gap) => set(gap, gapLineCount(gap)),
		close: (gap) => set(gap, 0),
	};
}
