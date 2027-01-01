import { useState } from "react";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";

export interface CollapsedDiff {
	/** The given diff, or the one that `open` loaded in its place. */
	file: ParsedFileDiff;
	/** It starts closed: it is long, or the review did not get its lines. */
	startsClosed: boolean;
	isOverThreshold: boolean;
	isOpen: boolean;
	hasLines: boolean;
	isLoading: boolean;
	error: string | null;
	open: () => void;
	close: () => void;
}

/** A long diff, or one whose lines the review did not get, starts closed. */
export function useCollapsedDiff(
	file: ParsedFileDiff,
	largeFileLineThreshold: number,
	onExpandDiff?: (file: ParsedFileDiff) => Promise<ParsedFileDiff | null>,
): CollapsedDiff {
	const [opened, setOpened] = useState(false);
	const [loaded, setLoaded] = useState<ParsedFileDiff | null>(null);
	const [isLoading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const hasNoPatch = file.hunks.length === 0;
	const isOverThreshold =
		file.hunks.reduce((total, { lines }) => total + lines.length, 0) >
		largeFileLineThreshold;
	const startsClosed = !file.binary && (hasNoPatch || isOverThreshold);
	return {
		file: loaded ?? file,
		startsClosed,
		isOverThreshold,
		isOpen: !startsClosed || opened,
		hasLines: !hasNoPatch || loaded !== null,
		isLoading,
		error,
		close: () => setOpened(false),
		open: () => {
			setOpened(true);
			if (!hasNoPatch || !onExpandDiff || isLoading) return;
			setLoading(true);
			setError(null);
			void onExpandDiff(file)
				.then(setLoaded)
				.catch((reason: unknown) => {
					setError(reason instanceof Error ? reason.message : String(reason));
				})
				.finally(() => setLoading(false));
		},
	};
}
