/**
 * The same text with the lines of Git. TypeScript also starts a new line at two rare
 * characters, and then each later line has another number than in the diff.
 */
export const gitLines = (text: string): string =>
	text.replace(/[\u2028\u2029]/g, " ");
