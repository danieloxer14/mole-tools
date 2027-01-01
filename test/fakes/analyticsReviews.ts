import type {
	CodeMode,
	Review,
} from "../../src/features/review/analytics/dashboard/model";

/** An invented review as the dashboard gets it: 100 lines in Layers, approved here. */
export const review = (
	number: number,
	{
		code,
		...change
	}: Partial<Review> & { code?: Partial<Record<CodeMode, number>> } = {},
): Review => ({
	id: `gitlab.example.com/acme/shop!${number}`,
	name: `Invented ${number}`,
	endedAt: "2027-03-01T10:00:00.000Z",
	approval: "app",
	wasTakenBack: false,
	hasOpenedCode: true,
	lines: 100,
	files: 5,
	isOwn: false,
	scores: { 0: 0, 1: 0, 2: 60, 3: 0, 4: 30, 5: 10 },
	importantLines: 40,
	codeMs: {
		layers: 0,
		files: 0,
		flows: 0,
		grouped: 0,
		...(code ?? { layers: 600_000 }),
	},
	firstMode: "layers",
	overviewMs: 60_000,
	modeChanges: 1,
	approvalMs: 600_000,
	clockMs: 900_000,
	doneLines: 80,
	openedLines: 90,
	doneByScore: { 0: 0, 1: 0, 2: 50, 3: 0, 4: 20, 5: 10 },
	items: [],
	important: { done: 30, neverOpened: 5, onlyPreview: 2, swept: 0 },
	doneUnopened: { part: 0, whole: 4 },
	doneBeforeEnd: { part: 1, whole: 4 },
	openedAgain: { part: 0, whole: 4 },
	takenAway: { part: 0, whole: 4 },
	repeats: {
		opens: 10,
		again: 1,
		looks: 0,
		ms: 600_000,
		againMs: 60_000,
		looksMs: 0,
	},
	chats: 1,
	messages: 3,
	comments: 2,
	importantComments: { part: 1, whole: 2 },
	commentsInRemote: 0,
	understanding: 4,
	...change,
});

export const reviews = (
	count: number,
	first: number,
	change: Parameters<typeof review>[1] = {},
): Review[] =>
	Array.from({ length: count }, (_, index) => review(first + index, change));
