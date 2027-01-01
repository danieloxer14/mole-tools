import { expect, test } from "bun:test";
import { blocksOf } from "./code-blocks";

const CODE = `async function save(items) {
	for (const item of items) {
		draw(item);
	}
	done(() => {
		later();
	});
	const short = () => 1;
}
function useSave() {
	return read();
}
const Lamp = memo(({ on }) => {
	return <b>{on}</b>;
});
type Send = (
	on: boolean,
) => void;
`;

test("finds functions and loops, and knows which functions run again", () => {
	expect(
		blocksOf("a.tsx", CODE).map(({ kind, startLine, endLine, runsAgain }) => [
			kind,
			startLine,
			endLine,
			runsAgain,
		]),
	).toEqual([
		["function", 1, 9, false],
		["loop", 2, 4, false],
		["function", 5, 7, false],
		["function", 10, 12, true],
		["function", 13, 15, true],
	]);
});

test("has the line numbers of Git after a character that starts a line only in TypeScript", () => {
	const code = 'const end = "\u2028";\nfunction run() {\n\tgo();\n}\n';
	expect(
		blocksOf("a.ts", code).map(({ startLine, endLine }) => [
			startLine,
			endLine,
		]),
	).toEqual([[2, 4]]);
});
