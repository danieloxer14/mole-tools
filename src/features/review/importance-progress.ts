import type { ImportanceScore } from "./importance";

/** How much of the importance is viewed. The page and the analytics use the same rule. */

const WEIGHTS: Record<ImportanceScore, number> = {
	1: 1,
	2: 2,
	3: 3,
	4: 5,
	5: 8,
};
const TOTAL = Object.values(WEIGHTS).reduce((sum, weight) => sum + weight, 0);
const TARGET = 13;

/** The number of changed lines with each score. */
export type ImportanceScoreCounts = Record<ImportanceScore, number>;

export interface ImportanceReviewProgress {
	value: number;
	total: number;
	threshold: number;
}

export function importanceProgress(
	viewed: ImportanceScoreCounts,
	all: ImportanceScoreCounts,
): ImportanceReviewProgress {
	let scoredLines = 0;
	let value = 0;
	let pendingWeight = 0;
	let highestRepresentedFraction = 0;
	for (const score of [1, 2, 3, 4, 5] as const) {
		const totalAtScore = all[score];
		scoredLines += totalAtScore;
		pendingWeight += WEIGHTS[score];
		if (totalAtScore > 0) {
			const fraction = viewed[score] / totalAtScore;
			value += pendingWeight * fraction;
			pendingWeight = 0;
			highestRepresentedFraction = fraction;
		}
	}
	value += pendingWeight * highestRepresentedFraction;
	return scoredLines === 0
		? { value: 0, total: 0, threshold: 0 }
		: { value, total: TOTAL, threshold: TARGET };
}
