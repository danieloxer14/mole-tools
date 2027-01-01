import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
	CodeSpan,
	FlowStep,
	FlowsContent,
	StepLink,
	StepLinkKind,
} from "../../src/features/review/flows/schema";
import type {
	ImportanceFile,
	ImportanceSpan,
} from "../../src/features/review/importance";
import type { Observer } from "../../src/features/review/ui/analytics/observer";
import { ObserverContext } from "../../src/features/review/ui/analytics/use-observer";
import type { FlowsHost } from "../../src/features/review/ui/flows/context";
import { FlowsPage } from "../../src/features/review/ui/flows/FlowsPage";
import { parseFileDiff } from "../../src/shared/diff-parse";
import { withMockFetch } from "./mockFetch";

/** An invented result, for tests of the page with the links of its steps. */

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
// The test DOM has no layout, so nothing scrolls.
window.HTMLElement.prototype.scrollBy = () => {};

/** The final code. A line with "+" is new, and each file is one step with these lines. */
const CODE = {
	"store.ts": [
		"+export function save(note: string) {",
		"+  return clean(note) + stamp();",
		"+}",
	],
	"text.ts": [
		" export function clean(text: string) {",
		" ",
		" ",
		" ",
		" ",
		"+  return text.trim();",
		" }",
	],
	"clock.ts": ['+export const stamp = () => "now";'],
	"button.ts": ['+export const press = () => save("a");'],
	"menu.ts": ['+export const choose = () => save("b");'],
	"lonely.ts": ["+export const alone = 1;"],
	"store.test.ts": ['+test("saves a note", () => save("c"));'],
	"page.test.ts": ['+test("shows a note", () => open());'],
};
type Path = keyof typeof CODE;

export const span = (path: Path, line: number, word: string): CodeSpan => {
	const startColumn = CODE[path][line - 1]?.slice(1).indexOf(word) ?? -1;
	if (startColumn < 0) throw new Error(`No ${word}`);
	return { path, line, startColumn, endColumn: startColumn + word.length };
};
const idOf = (path: Path) => path.replace(/\.ts$/, "");

export function codeLink(
	use: CodeSpan,
	declared: CodeSpan,
	kind: StepLinkKind = "calls",
): StepLink {
	const [from, to] = [use, declared].map(({ path }) => idOf(path as Path));
	return {
		from: from ?? "",
		to: to ?? "",
		kind,
		source: "code",
		proof: {
			name: "",
			from: use,
			to: declared,
			places: 1,
			marks: [{ from: use, declared }],
		},
	};
}

const DIFF = Object.entries(CODE).map(([path, lines]) =>
	parseFileDiff({
		path,
		statOnly: false,
		patch: [
			`diff --git a/${path} b/${path}`,
			...(lines.some((line) => line.startsWith(" "))
				? [`--- a/${path}`, `+++ b/${path}`]
				: ["new file mode 100644", "--- /dev/null", `+++ b/${path}`]),
			// The unchanged declaration is outside of the diff.
			...(path === "text.ts"
				? ["@@ -6,1 +6,2 @@", ...lines.slice(5)]
				: [`@@ -0,0 +1,${lines.length} @@`, ...lines]),
		].join("\n"),
		insertions: lines.filter((line) => line.startsWith("+")).length,
		deletions: 0,
	}),
);
const STEPS = (Object.keys(CODE) as Path[]).map(
	(path): FlowStep => ({
		id: idOf(path),
		source: "agent",
		title: `Step ${idOf(path)}`,
		texts: null,
		ranges: CODE[path].flatMap((line, index) =>
			line.startsWith("+")
				? [
						{
							path,
							side: "new" as const,
							startLine: index + 1,
							endLine: index + 1,
						},
					]
				: [],
		),
		files: [],
	}),
);
const stops = (...steps: string[]) =>
	steps.map((step) => ({ step, note: `At ${step}`, way: null }));

export const CONTENT: FlowsContent = {
	steps: STEPS,
	links: [
		codeLink(span("button.ts", 1, "save"), span("store.ts", 1, "save")),
		codeLink(span("menu.ts", 1, "save"), span("store.ts", 1, "save")),
		codeLink(span("store.ts", 2, "clean"), span("text.ts", 1, "clean")),
		codeLink(span("store.ts", 2, "stamp"), span("clock.ts", 1, "stamp")),
		codeLink(
			span("store.test.ts", 1, "save"),
			span("store.ts", 1, "save"),
			"tests",
		),
	],
	outsideUses: [],
	implementations: [],
	flows: [
		{ id: "f1", name: "Save", stops: stops("button", "store", "text") },
		{ id: "f2", name: "Choose", stops: stops("menu", "store") },
	],
	leftOutFlows: [],
	viewed: {},
	notes: { noAnalysis: null, failedCalls: {} },
};

export const score = (
	path: Path,
	score: ImportanceSpan["score"],
	line = 1,
) => ({
	path,
	title: path,
	spans: [
		{
			side: "new" as const,
			startLine: line,
			endLine: line,
			score,
			reason: "Because",
		},
	],
});

/** Scores that are ready. */
export const scored = (
	...files: ImportanceFile[]
): FlowsHost["importance"] => ({
	status: "ready",
	files,
	canRetry: false,
	retry: () => {},
});

/** The real page, with an invented result. */
export function openFlowsPage(
	change: Partial<FlowsContent> = {},
	hostChange: Partial<FlowsHost> = {},
	observer: Observer | null = null,
) {
	const content = { ...CONTENT, ...change };
	const realFetch = globalThis.fetch;
	globalThis.fetch = withMockFetch(async (input) => {
		const path = new URL(String(input), "http://localhost").searchParams.get(
			"path",
		) as Path;
		return new Response(CODE[path].map((line) => line.slice(1)).join("\n"));
	});
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	const seen = {
		viewed: [] as [readonly string[], boolean][],
		openedInCode: 0,
	};
	let setHost: (change: Partial<FlowsHost>) => void = () => {};
	const Page = () => {
		const [viewed, setViewed] = useState(content.viewed);
		const [host, setHostState] = useState(hostChange);
		setHost = (next) => setHostState((now) => ({ ...now, ...next }));
		return (
			<FlowsPage
				buildId="b1"
				content={{ ...content, viewed }}
				diff={DIFF}
				isBuilding={false}
				outOfDate={false}
				setViewed={(ids, isViewed) => {
					seen.viewed.push([ids, isViewed]);
					setViewed((now) => {
						const next = { ...now };
						for (const id of ids)
							if (isViewed) next[id] = "now";
							else delete next[id];
						return next;
					});
				}}
				host={{
					token: "t",
					comments: { drafts: [], discussions: [] },
					importance: scored(),
					largeFileLineThreshold: 800,
					diffMode: "inline",
					onDiffModeChange: () => {},
					summaryOpen: false,
					onSummaryOpenChange: () => {},
					onContestImportance: () => {},
					onOpenCode: () => seen.openedInCode++,
					...host,
				}}
			/>
		);
	};
	act(() =>
		root.render(
			<ObserverContext.Provider value={observer}>
				<Page />
			</ObserverContext.Provider>,
		),
	);
	const find = (selector: string, text = ""): HTMLElement => {
		const found = [...document.querySelectorAll<HTMLElement>(selector)].find(
			(each) =>
				(each.getAttribute("aria-label") ?? each.textContent ?? "").includes(
					text,
				),
		);
		if (!found) throw new Error(`No ${selector} ${text}: ${text_()}`);
		return found;
	};
	const text_ = () => document.body.textContent ?? "";
	// Each event has its own place, as from a hand that moves.
	let clientX = 0;
	const pointer = (type: string, on: Element, init: MouseEventInit = {}) =>
		on.dispatchEvent(
			Object.assign(
				new window.MouseEvent(type, {
					bubbles: true,
					clientX: clientX++,
					...init,
				}),
				{
					pointerType: "mouse",
				},
			),
		);
	return {
		seen,
		find,
		text: text_,
		has: (selector: string) => document.querySelector(selector) !== null,
		/** The number and title of the open step. */
		step: () =>
			document.querySelector("[aria-label='Open step'] h2")?.textContent ?? "",
		card: (id: string) => find(`[data-card="${id}"]`),
		/** Without the preview, which has its own marks. */
		name: (path: Path, line: number, word: string) =>
			find(
				`[data-link-line="${path}:${line}"] [data-link-name="${span(path, line, word).startColumn}"]`,
			),
		label: (path: Path, line: number) =>
			find(`[data-link-line="${path}:${line}"] .link-label`),
		press: (on: Element) =>
			act(() => {
				pointer("pointerdown", on);
				(on as HTMLElement).click();
			}),
		key: (key: string, on: Element = document.body) =>
			act(() => {
				on.dispatchEvent(
					new window.KeyboardEvent("keydown", {
						key,
						bubbles: true,
						cancelable: true,
					}),
				);
			}),
		pointer: (type: string, on: Element, init?: MouseEventInit) =>
			act(() => {
				pointer(type, on, init);
			}),
		/** The pointer comes to an element, and moves on it. */
		pointAt: (on: Element) =>
			act(() => {
				pointer("pointerover", on);
				pointer("pointermove", on);
			}),
		leave: (on: Element) =>
			act(() => {
				pointer("pointerout", on, { relatedTarget: document.body });
			}),
		wait: (ms: number) => act(() => Bun.sleep(ms)),
		setHost: (next: Partial<FlowsHost>) => act(() => setHost(next)),
		close: () => {
			act(() => root.unmount());
			container.remove();
			globalThis.fetch = realFetch;
		},
	};
}
