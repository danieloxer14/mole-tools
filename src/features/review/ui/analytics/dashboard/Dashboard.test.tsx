import { afterEach, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { review, reviews } from "../../../../../../test/fakes/analyticsReviews";
import { generalOf } from "../../../analytics/dashboard/general";
import type {
	DashboardAnswer,
	Filter,
	General,
} from "../../../analytics/dashboard/model";
import { TooltipProvider } from "../../components/ui/tooltip";
import { Dashboard } from "./Dashboard";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const NO_EVENTS = generalOf([], { from: null, to: null });
const THIS = "gitlab.example.com/acme/shop!1";
const answer = (
	change: Partial<DashboardAnswer> & { numbers?: Partial<General> } = {},
): DashboardAnswer => {
	const { numbers, ...rest } = change;
	return {
		prs: [
			{ id: THIS, name: "Invented 1", lastAt: "", hasData: true },
			{ id: `${THIS}2`, name: "Add a cart", lastAt: "", hasData: false },
		],
		general: { ...NO_EVENTS, ...numbers },
		reviews: [],
		peers: [],
		fileBytes: 4_000,
		currentPr: THIS,
		isRecording: true,
		...rest,
	};
};

const realFetch = globalThis.fetch;
let root: Root;
let asked: Filter[];
let closed: number;
beforeEach(() => {
	sessionStorage.clear();
	asked = [];
	closed = 0;
	const box = document.createElement("div");
	document.body.append(box);
	root = createRoot(box);
});
afterEach(() => {
	act(() => root.unmount());
	document.body.replaceChildren();
	globalThis.fetch = realFetch;
});

async function open(given: DashboardAnswer | { error: string }) {
	globalThis.fetch = Object.assign(
		async (_: RequestInfo | URL, init?: RequestInit) => {
			asked.push(JSON.parse(String(init?.body)));
			return Response.json(given, { status: "error" in given ? 500 : 200 });
		},
		{ preconnect: () => {} },
	);
	await act(async () => {
		root.render(
			<TooltipProvider>
				<Dashboard token="t" isOpen onClose={() => closed++} />
			</TooltipProvider>,
		);
		await Bun.sleep(5);
	});
}
const text = () => document.body.textContent ?? "";
const press = (label: string) =>
	act(async () => {
		const found = [
			...document.querySelectorAll<HTMLElement>("button, [role=checkbox]"),
		].find(
			(each) => (each.getAttribute("aria-label") ?? each.textContent) === label,
		);
		if (!found) throw new Error(`No ${label}`);
		found.click();
		await Bun.sleep(5);
	});

test("with no events, each number is a dash and says why", async () => {
	await open(answer());
	expect(text()).toContain("PRs reviewed–No file or step was marked");
	expect(text()).toContain("No review to compare yet");
	expect(text()).not.toContain("Time to approval, by PR size");
});

test("an opened file with no mark is not a silent zero", async () => {
	await open(answer({ numbers: { openedLines: 120, openedFiles: 3 } }));
	expect(text()).toContain("Lines done–120 opened, none marked");
});

test("with few PRs there is no median and no percentage", async () => {
	const few = [
		...reviews(2, 1, { approvalMs: 61_000 }),
		review(3, { code: { flows: 600_000 }, approvalMs: 125_000 }),
	];
	await open(answer({ reviews: few }));
	expect(text()).toContain("Too few PRs to compare");
	expect(text()).toContain("Layers / Files has 2 PRs and Flows has 1 PR.");
	expect(text()).toContain("This page cannot say which mode is better");
	const quality = [...document.querySelectorAll("tr")].find((row) =>
		row.textContent?.startsWith("Important lines done"),
	);
	expect(quality?.textContent).toContain("60 of 80");
	expect(quality?.textContent).not.toContain("%");
	expect(document.querySelector("[data-tip^=Median]")).toBeNull();
	// The values are there without the chart.
	const values = [...document.querySelectorAll("details tr")].map(
		(row) => row.textContent,
	);
	expect(values).toContain("SLayers / Files2–1 min, 1 min");
});

test("from 5 PRs on there is a median", async () => {
	const many = [
		...reviews(5, 1, { approvalMs: 120_000 }),
		...reviews(5, 11, { code: { flows: 600_000 }, lines: 400 }),
	];
	await open(answer({ reviews: many }));
	expect(text()).toContain("Early: differences can be chance");
	expect(text()).toContain(
		"Flows has larger PRs (400 changed lines against 100)",
	);
	expect(document.querySelector('[data-tip="Median: 2 min"]')).not.toBeNull();
	await press("Files as its own group");
	expect(text()).not.toContain("Layers / Files5");
});

test("Flows together is there only with both views, and makes one group", async () => {
	const inFlows = reviews(3, 1, { code: { flows: 600_000 } });
	await open(answer({ reviews: inFlows }));
	expect(text()).not.toContain("Flows together");
	act(() => root.render(<span />));
	const inGroups = reviews(3, 11, { code: { grouped: 600_000 } });
	await open(answer({ reviews: [...inFlows, ...inGroups] }));
	expect(text()).toContain("Flows has 3 PRs and Grouped flows has 3 PRs");
	expect(text()).not.toContain("Mixed0");
	expect(document.querySelector("[data-tip^=Median]")).toBeNull();
	await press("Flows together");
	expect(text()).toContain("Flows (both) has 6 PRs");
	expect(document.querySelector("[data-tip^=Median]")).not.toBeNull();
});

test("says how much code was opened again", async () => {
	const repeats = {
		opens: 20,
		again: 5,
		looks: 2,
		ms: 600_000,
		againMs: 60_000,
		looksMs: 30_000,
	};
	await open(
		answer({
			reviews: [
				...reviews(5, 1),
				...reviews(5, 11, { code: { grouped: 600_000 }, repeats }),
			],
		}),
	);
	const row = (name: string) =>
		[...document.querySelectorAll("tr")]
			.find((each) => each.querySelector("th")?.textContent?.startsWith(name))
			?.textContent?.replaceAll("\u00a0", " ");
	expect(row("Opened again")).toContain("10% (5 of 50)25% (25 of 100)");
	expect(row("Time on code opened again")).toContain("10% (5 min of 50 min)");
	expect(row("Time on these looks")).toContain("not known in Code");
});

test("a mark says which PR it is", async () => {
	await open(answer({ reviews: [review(7, { approvalMs: 120_000 })] }));
	const mark = [...document.querySelectorAll("[data-tip]")].find((each) =>
		each.getAttribute("data-tip")?.includes("On the clock"),
	);
	act(() => {
		mark?.dispatchEvent(
			new window.MouseEvent("pointermove", { bubbles: true }),
		);
	});
	expect(text()).toContain("Invented 7\n2 min\nOn the clock: 15 min");
});

test("one PR is beside the others of its size", async () => {
	sessionStorage.setItem("analytics-filter", JSON.stringify({ prs: [THIS] }));
	await open(
		answer({
			reviews: [
				review(1, { code: { layers: 380, flows: 620 }, approvalMs: 90_000 }),
			],
			peers: reviews(5, 2, { approvalMs: 300_000 }),
		}),
	);
	expect(asked).toEqual([expect.objectContaining({ prs: [THIS] })]);
	expect(text()).toContain(
		"This PR is in Mixed. Your time on code: Flows 62%, Layers 38%.",
	);
	expect(text()).toContain("Time to approval1.5 min 5 min");
	expect(text()).not.toContain("by PR size");
});

test("This PR is a filter, and it stays", async () => {
	await open(answer());
	await press("This PR");
	expect(asked.at(-1)?.prs).toEqual([THIS]);
	expect(sessionStorage.getItem("analytics-filter")).toContain(THIS);
	expect(text()).toContain("did not end in this range");
	await press("This PR");
	expect(asked.at(-1)?.prs).toBeNull();
});

test("says when the file cannot be written or read", async () => {
	await open(answer({ isRecording: false }));
	expect(text()).toContain("this review is not recorded");
	act(() => root.render(<span />));
	await open({ error: "file is not a database" });
	expect(text()).toContain("could not be read: file is not a database");
});

test("closes with Escape and with its button", async () => {
	await open(answer());
	act(() => {
		document.activeElement?.dispatchEvent(
			new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
		);
	});
	expect(closed).toBe(1);
	await press("Close");
	expect(closed).toBe(2);
});
