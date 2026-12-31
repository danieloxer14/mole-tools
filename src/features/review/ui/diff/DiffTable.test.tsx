import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type {
	DiffHunk,
	DiffLine,
	ParsedFileDiff,
} from "../../../../shared/diff-parse";
import { DiffTable } from "./DiffTable";
import type { DiffComments, DiffLineSelection } from "./types";
import { useCollapsedDiscussions } from "./use-collapsed-discussions";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const context = (oldLine: number, newLine: number, text: string): DiffLine => ({
	kind: "context",
	oldLine,
	newLine,
	text,
});
const add = (newLine: number, text: string): DiffLine => ({
	kind: "add",
	oldLine: null,
	newLine,
	text,
});
const del = (oldLine: number, text: string): DiffLine => ({
	kind: "del",
	oldLine,
	newLine: null,
	text,
});

const SOURCE = "one\nmine\nthree\nfour\ntheirs\nsix\nseven\nlate\nnine\n";
const FIRST: DiffHunk = {
	header: "@@ -1,5 +1,6 @@ function send()",
	oldStart: 1,
	oldLines: 5,
	newStart: 1,
	newLines: 6,
	lines: [
		context(1, 1, "one"),
		add(2, "mine"),
		context(2, 3, "three"),
		context(3, 4, "four"),
		del(4, "before"),
		add(5, "theirs"),
		context(5, 6, "six"),
	],
};
const SECOND: DiffHunk = {
	header: "@@ -6,0 +8,1 @@ function wait()",
	oldStart: 6,
	oldLines: 0,
	newStart: 8,
	newLines: 1,
	lines: [add(8, "late")],
};
const FILE: ParsedFileDiff = {
	oldPath: "src/send.ts",
	newPath: "src/send.ts",
	status: "modified",
	binary: false,
	insertions: 3,
	deletions: 1,
	hunks: [FIRST, SECOND],
};
const PART: DiffHunk = {
	header: "@@ -1,0 +2,1 @@",
	oldStart: 1,
	oldLines: 0,
	newStart: 2,
	newLines: 1,
	lines: [add(2, "mine")],
};

let mounted: { root: Root; container: HTMLElement }[] = [];
afterEach(() => {
	for (const { root, container } of mounted) {
		act(() => root.unmount());
		container.remove();
	}
	mounted = [];
});

function Table({
	comments,
	...props
}: Partial<Parameters<typeof DiffTable>[0]> & { comments: DiffComments }) {
	return (
		<DiffTable
			file={FILE}
			mode="inline"
			fileContents={SOURCE}
			wholeFile={false}
			find={{
				query: "",
				currentId: null,
				registerRow: () => {},
				forceContext: false,
			}}
			collapsedDiscussions={useCollapsedDiscussions(comments)}
			comments={comments}
			{...props}
		/>
	);
}

function mount(props: Partial<Parameters<typeof DiffTable>[0]>) {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted.push({ root, container });
	const tagged: DiffLineSelection[] = [];
	const commented: DiffLineSelection[] = [];
	const comments: DiffComments = {
		onLineSelection: (selection) => tagged.push(selection),
		onCommentSelection: (selection) => commented.push(selection),
		...props.comments,
	};
	act(() => root.render(<Table {...props} comments={comments} />));
	const press = (text: string) => {
		const buttons = [...container.querySelectorAll("button")].filter((button) =>
			button.textContent?.includes(text),
		);
		for (const button of buttons)
			act(() => {
				// A button that can start a drag takes only the key. The others take the click.
				button.dispatchEvent(
					new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
				);
				button.click();
			});
	};
	return { container, tagged, commented, press };
}

const rows = (container: HTMLElement) =>
	[...container.querySelectorAll("tr.diff-line")].map((row) => [
		/diff-line-(\w+)/.exec(row.className)?.[1],
		row
			.querySelector(".line-text")
			?.textContent?.slice(1)
			.replace(/(Tag line|Comment)+$/, ""),
		row.querySelectorAll(".line-actions button").length,
	]);

test("the parts and the gaps are together the full file, in order", () => {
	const { container, press } = mount({ parts: [PART] });
	expect(rows(container)).toEqual([["add", "mine", 2]]);
	expect(container.textContent).toContain("Expand lines 1-1");
	expect(container.textContent).toContain(
		"Expand lines 3-9, with 3 other changed lines",
	);
	press("Expand all");
	expect(rows(container)).toEqual([
		["context", "one", 2],
		["add", "mine", 2],
		["context", "three", 2],
		["context", "four", 2],
		["del", "before", 2],
		["add", "theirs", 2],
		["context", "six", 2],
		// In no hunk of the diff: only a tag, as in the Code tab.
		["context", "seven", 1],
		["add", "late", 2],
		["context", "nine", 1],
	]);
});

test("a comment and a tag from a part are equal to those from the full diff", () => {
	const inCode = mount({ wholeFile: true });
	const inPart = mount({ wholeFile: true, parts: [PART] });
	for (const { press } of [inCode, inPart]) {
		press("Comment");
		press("Tag line");
	}
	expect(inCode.commented).toHaveLength(8);
	expect(inPart.commented).toEqual(inCode.commented);
	expect(inCode.tagged).toHaveLength(10);
	expect(inPart.tagged).toEqual(inCode.tagged);
});

test("Find gives the rows of a part the same names as in the full diff", () => {
	const find = {
		query: "e",
		currentId: null,
		registerRow: () => {},
		forceContext: true,
	};
	const ids = (container: HTMLElement) =>
		[...container.querySelectorAll("[data-find-line]")].map((row) =>
			row.getAttribute("data-find-line"),
		);
	expect(ids(mount({ find, parts: [PART] }).container)).toEqual(
		ids(mount({ find }).container),
	);
});

test("marks the lines that the view is about, and the changes of others", () => {
	const { container, press } = mount({
		parts: [PART],
		decorate: ({ kind, newLine }) =>
			kind === "context" ? {} : { isOwn: newLine === 2 },
	});
	press("Expand all");
	const texts = (selector: string) =>
		[...container.querySelectorAll(selector)].map((element) =>
			element
				.closest("tr")
				?.querySelector(".line-text")
				?.textContent?.slice(1)
				.replace(/(Tag line|Comment)+$/, ""),
		);
	expect(texts(".own-sign")).toEqual(["mine"]);
	expect(texts(".other-line")).toEqual(["before", "theirs", "late"]);
});

test("a deleted file does not offer its lines a second time", () => {
	const { container } = mount({
		file: {
			...FILE,
			newPath: null,
			status: "deleted",
			hunks: [
				{
					header: "@@ -1,2 +0,0 @@",
					oldStart: 1,
					oldLines: 2,
					newStart: 0,
					newLines: 0,
					lines: [del(1, "one"), del(2, "two")],
				},
			],
		},
		fileContents: "one\ntwo\n",
	});
	expect(container.textContent).not.toContain("Expand");
});
