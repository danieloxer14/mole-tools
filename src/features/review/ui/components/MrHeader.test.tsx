import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { MrApprovalState } from "../../../../ports/git-host";
import {
	type ApprovalAction,
	approvalPillLabel,
	approveDisabledReason,
	approveTooltip,
	filesChangedLabel,
	headerTitle,
	MrHeader,
	type MrHeaderProps,
	type ReviewView,
	shaButtonLabel,
	shortSha,
	tabTitle,
} from "./MrHeader";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) {
		act(() => root.unmount());
	}
	document.body.replaceChildren();
});

const approval: MrApprovalState = {
	approved: true,
	currentUser: "reviewer",
	approvalsLeft: 0,
	approvedBy: ["reviewer", "maintainer"],
	rules: [
		{
			name: "default",
			approvalsRequired: 2,
			approvalsLeft: 0,
			approvedBy: ["reviewer", "maintainer"],
		},
	],
};

const base: MrHeaderProps = {
	mr: {
		iid: 42,
		title: "Add review header",
		webUrl: "https://gitlab.example.test/group/project/-/merge_requests/42",
		state: "opened",
		provider: "gitlab",
	},
	view: "code",
	flows: null,
	onViewChange: () => {},
	headSha: "1234567890abcdef1234567890abcdef12345678",
	filesChanged: 3,
	insertions: 12,
	deletions: 4,
	approval,
	approvalLoading: false,
	approvalAction: null,
	onApprovalAction: () => {},
	freshness: null,
	refreshing: false,
	layerGenerating: false,
	onRefresh: () => {},
	onUpdateAutoOpened: () => {},
	onOpenSettings: () => {},
};

function render(overrides: Partial<MrHeaderProps> = {}): HTMLDivElement {
	const container = document.createElement("div");
	container.innerHTML = renderToStaticMarkup(
		<MrHeader {...base} {...overrides} />,
	);
	return container;
}

interface InteractiveRender {
	container: HTMLDivElement;
	root: Root;
}

test("the analytics button is directly left of the remote link, and only when it is on", () => {
	const labels = (onOpenAnalytics: (() => void) | null) =>
		[
			...render({ onOpenAnalytics }).querySelectorAll(
				"[data-header-actions] :is(a, button)",
			),
		].map((each) => each.getAttribute("aria-label"));
	const on = labels(() => {});
	expect(on[on.indexOf("Open in GitLab") - 1]).toBe("Review analytics");
	expect(labels(null)).not.toContain("Review analytics");
});

function renderInteractive(
	overrides: Partial<MrHeaderProps> = {},
): InteractiveRender {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	roots.push(root);
	act(() => {
		root.render(<MrHeader {...base} {...overrides} />);
	});
	return { container, root };
}

function expectBefore(before: Element | null, after: Element | null): void {
	expect(before).not.toBeNull();
	expect(after).not.toBeNull();
	if (before !== null && after !== null) {
		expect(
			Boolean(
				before.compareDocumentPosition(after) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);
	}
}

test("reports copied only after clipboard write succeeds", async () => {
	let resolveCopy!: () => void;
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: {
			writeText: () =>
				new Promise<void>((resolve) => {
					resolveCopy = resolve;
				}),
		},
	});
	const rendered = renderInteractive();
	const button = rendered.container.querySelector<HTMLButtonElement>(
		'button[aria-label="Copy commit sha"]',
	);
	expect(button).not.toBeNull();

	act(() => button?.click());
	expect(rendered.container.textContent).toContain("12345678");
	expect(rendered.container.textContent).not.toContain("Copied");

	await act(async () => {
		resolveCopy();
		await Promise.resolve();
	});
	expect(rendered.container.textContent).toContain("Copied");
});

test("does not report copied when clipboard write fails", async () => {
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: {
			writeText: () => Promise.reject(new Error("clipboard unavailable")),
		},
	});
	const rendered = renderInteractive();
	const button = rendered.container.querySelector<HTMLButtonElement>(
		'button[aria-label="Copy commit sha"]',
	);
	expect(button).not.toBeNull();

	act(() => button?.click());
	await act(async () => {
		await Promise.resolve();
	});
	expect(rendered.container.textContent).not.toContain("Copied");
});

test("renders Review view toggle first with the active option pressed", () => {
	const header = render().querySelector("header");
	const toggle = header?.firstElementChild;
	const defaultOptions = Array.from(toggle?.querySelectorAll("button") ?? []);
	const overviewHeader = render({ view: "overview" }).querySelector("header");
	const overviewToggle = overviewHeader?.firstElementChild;
	const overviewOptions = Array.from(
		overviewToggle?.querySelectorAll("button") ?? [],
	);

	expect(toggle?.getAttribute("data-slot")).toBe("toggle-group");
	expect(toggle?.getAttribute("aria-label")).toBe("Review view");
	expect(defaultOptions.map((button) => button.textContent?.trim())).toEqual([
		"Overview",
		"Code",
	]);
	expect(defaultOptions[0]?.getAttribute("aria-pressed")).toBe("false");
	expect(defaultOptions[1]?.getAttribute("aria-pressed")).toBe("true");
	expect(overviewOptions[0]?.getAttribute("aria-pressed")).toBe("true");
	expect(overviewOptions[1]?.getAttribute("aria-pressed")).toBe("false");
});

test("keeps toggle options intrinsic and preserves title on narrow screens", () => {
	const header = render().querySelector("header");
	const title = header?.querySelector("h1");
	const options = Array.from(
		header?.querySelectorAll('[aria-label="Review view"] button') ?? [],
	);

	expect(header?.className).toContain("flex-wrap");
	expect(header?.className).toContain("lg:flex-nowrap");
	expect(title?.className).toContain("basis-full");
	expect(title?.className).toContain("break-words");
	expect(title?.className).toContain("lg:truncate");
	expect(title?.className).toContain("lg:basis-auto");
	expect(options).toHaveLength(2);
	for (const option of options) {
		expect(option.className).toContain("!flex-none");
		expect(option.className).toContain("!h-9");
		expect(option.className).toContain("!min-w-fit");
		expect(option.className).toContain("!px-4");
		expect(option.className).toContain("!text-sm");
		expect(option.className).not.toContain("max-lg:");
	}
});

test("selecting Overview reports the overview view", () => {
	const changes: ReviewView[] = [];
	const { container } = renderInteractive({
		onViewChange: (view) => changes.push(view),
	});
	const toggle = container.querySelector('[aria-label="Review view"]');
	const overview = Array.from(toggle?.querySelectorAll("button") ?? []).find(
		(button) => button.textContent?.trim() === "Overview",
	);

	act(() => overview?.click());

	expect(changes).toEqual(["overview"]);
});

test("selecting Code reports the code view", () => {
	const changes: ReviewView[] = [];
	const { container } = renderInteractive({
		view: "overview",
		onViewChange: (view) => changes.push(view),
	});
	const code = Array.from(
		container
			.querySelector('[aria-label="Review view"]')
			?.querySelectorAll("button") ?? [],
	).find((button) => button.textContent?.trim() === "Code");

	act(() => code?.click());

	expect(changes).toEqual(["code"]);
});

test("ignores the empty selection when the active Code option is clicked", () => {
	const changes: ReviewView[] = [];
	const { container } = renderInteractive({
		onViewChange: (view) => changes.push(view),
	});
	const code = Array.from(
		container
			.querySelector('[aria-label="Review view"]')
			?.querySelectorAll("button") ?? [],
	).find((button) => button.textContent?.trim() === "Code");

	act(() => code?.click());

	expect(changes).toEqual([]);
});

test("renders title, sha identity, approved pill, and GitLab link", () => {
	const container = render();
	const title = container.querySelector("h1");
	const sha = container.querySelector<HTMLButtonElement>(
		'button[aria-label="Copy commit sha"]',
	);
	const status = container.querySelector('[data-approval="approved"]');
	const link = container.querySelector<HTMLAnchorElement>('a[target="_blank"]');

	expect(title?.textContent).toBe("Add review header");
	expect(title?.getAttribute("title")).toBe("Add review header");
	expect(sha?.textContent).toContain("12345678");
	expect(sha?.getAttribute("title")).toBe(base.headSha);
	expect(status?.textContent).toBe("Approved");
	expect(status?.getAttribute("title")).toBe(
		"Approved by reviewer, maintainer",
	);
	expect(link?.getAttribute("href")).toBe(base.mr.webUrl);
	expect(link?.getAttribute("target")).toBe("_blank");
	expect(link?.getAttribute("aria-label")).toBe("Open in GitLab");
	expect(link?.getAttribute("title")).toBeNull();
});

test("renders GitHub link for GitHub pull requests", () => {
	const link = render({
		mr: { ...base.mr, provider: "github" },
	}).querySelector<HTMLAnchorElement>('a[aria-label="Open in GitHub"]');

	expect(link?.getAttribute("href")).toBe(base.mr.webUrl);
});

test("hides the update button when no update is available", () => {
	expect(render().querySelector("[data-update-available]")).toBeNull();
	expect(
		render({ update: null }).querySelector("[data-update-available]"),
	).toBeNull();
});

test("keeps review controls when an update is available", () => {
	const container = render({
		update: {
			latest: "0.10.0",
			releases: [],
			autoOpen: false,
		},
	});
	const header = container.querySelector("header");
	const viewToggle = header?.querySelector('[aria-label="Review view"]');
	const title = header?.querySelector("h1");
	const actionGroup = container.querySelector<HTMLDivElement>(
		"[data-header-actions]",
	);
	const updateButton = container.querySelector<HTMLButtonElement>(
		"[data-update-available]",
	);

	expect(viewToggle).not.toBeNull();
	expect(title?.textContent).toBe("Add review header");
	expect(updateButton?.textContent).toBe("Update 0.10.0 available");
	expect(updateButton?.parentElement).toBe(actionGroup);
	expect(actionGroup?.querySelector('[aria-label="Settings"]')).not.toBeNull();
	expect(
		container.querySelector('[aria-label="Refresh review and layers"]'),
	).not.toBeNull();
	expect(
		container.querySelector('[aria-label="Open in GitLab"]'),
	).not.toBeNull();
	expect(container.querySelector('[aria-label="Unapprove"]')).not.toBeNull();
	expect(container.querySelector("[data-approval]")).not.toBeNull();
	expect(container.querySelector("[data-files-changed]")?.textContent).toBe(
		"3 files changed",
	);
	expect(container.querySelector("[data-insertions]")?.textContent).toBe("+12");
	expect(container.querySelector("[data-deletions]")?.textContent).toBe("−4");
});
test("forwards automatic update opening while keeping the header button visible", () => {
	const shownVersions: string[] = [];
	const { container } = renderInteractive({
		update: {
			latest: "0.10.0",
			releases: [],
			autoOpen: true,
		},
		onUpdateAutoOpened: (version) => shownVersions.push(version),
	});

	expect(container.querySelector("[data-update-available]")?.textContent).toBe(
		"Update 0.10.0 available",
	);
	expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
	expect(shownVersions).toEqual(["0.10.0"]);
});

test("renders diff totals right of approval pill with diff colours", () => {
	const container = render();
	const stats = container.querySelector("[data-diff-stats]");
	const sha = container.querySelector('button[aria-label="Copy commit sha"]');

	expectBefore(container.querySelector('[data-approval="approved"]'), stats);
	expect(container.querySelector("[data-files-changed]")?.textContent).toBe(
		"3 files changed",
	);
	const insertions = container.querySelector("[data-insertions]");
	expect(insertions?.textContent).toBe("+12");
	expect(insertions?.className).toContain("text-success");
	const deletions = container.querySelector("[data-deletions]");
	expect(deletions?.textContent).toBe("−4");
	expect(deletions?.className).toContain("text-destructive");
	expect(stats?.parentElement).toBe(sha?.parentElement);
});

test("orders title, commit metadata, and header actions on one line", () => {
	const container = render({ freshness: { stale: true } });
	const title = container.querySelector("h1");
	const sha = container.querySelector('button[aria-label="Copy commit sha"]');
	const ordered = [
		title,
		sha,
		container.querySelector('[data-freshness="stale"]'),
		container.querySelector('[data-approval="approved"]'),
		container.querySelector("[data-files-changed]"),
		container.querySelector("[data-insertions]"),
		container.querySelector("[data-deletions]"),
		container.querySelector('button[aria-label="Refresh review and layers"]'),
		container.querySelector('a[aria-label="Open in GitLab"]'),
		container.querySelector('button[aria-label="Unapprove"]'),
		container.querySelector('button[aria-label="Settings"]'),
	];

	expect(title?.nextElementSibling?.querySelector("[data-sha-control]")).toBe(
		sha,
	);
	for (let index = 1; index < ordered.length; index += 1) {
		expectBefore(ordered[index - 1] ?? null, ordered[index] ?? null);
	}
});

test("renders diff totals without approval pill", () => {
	for (const overrides of [{ approval: null }, { approvalLoading: true }]) {
		const container = render(overrides);

		expect(container.querySelector("[data-approval]")).toBeNull();
		expect(container.querySelector("[data-diff-stats]")).not.toBeNull();
	}
});

test("falls back to IID when title is empty", () => {
	const title = render({ mr: { ...base.mr, title: "" } }).querySelector("h1");

	expect(title?.textContent).toBe("!42");
	expect(title?.getAttribute("title")).toBe("");
});

test("hides approval pill while loading or unavailable", () => {
	expect(
		render({ approvalLoading: true }).querySelector("[data-approval]"),
	).toBeNull();
	expect(
		render({ approval: null }).querySelector("[data-approval]"),
	).toBeNull();
	const notApproved = render({
		approval: { ...approval, approved: false },
	}).querySelector('[data-approval="not-approved"]');

	expect(notApproved?.textContent).toBe("Not approved");
});
test("renders only merged status and keeps other header controls", () => {
	const mergedApprovals = [
		{ approval, approvalLoading: false },
		{ approval: { ...approval, approved: false }, approvalLoading: false },
		{ approval: null, approvalLoading: false },
		{ approval, approvalLoading: true },
	] satisfies Array<Pick<MrHeaderProps, "approval" | "approvalLoading">>;

	for (const approvalProps of mergedApprovals) {
		const container = render({
			...approvalProps,
			mr: { ...base.mr, state: "merged" },
		});

		expect(
			container.querySelectorAll('[data-lifecycle="merged"]'),
		).toHaveLength(1);
		expect(
			container.querySelector('[data-lifecycle="merged"]')?.textContent,
		).toBe("Merged");
		expect(container.querySelector("[data-approval]")).toBeNull();
		expect(container.querySelector("#approve-tooltip")).toBeNull();
		expect(
			container.querySelector('[aria-describedby="approve-tooltip"]'),
		).toBeNull();
		expect(container.querySelector('button[aria-label="Approve"]')).toBeNull();
		expect(
			container.querySelector('button[aria-label="Unapprove"]'),
		).toBeNull();
		expect(container.textContent).not.toMatch(/approved|unapprove|approve/i);
		expect(container.querySelector("[data-diff-stats]")).not.toBeNull();
		expect(
			container.querySelector('button[aria-label="Refresh review and layers"]'),
		).not.toBeNull();
		expect(
			container.querySelector('a[aria-label="Open in GitLab"]'),
		).not.toBeNull();
		expect(
			container.querySelector('button[aria-label="Settings"]'),
		).not.toBeNull();
	}
});

test("preserves approval status and disabled controls for nonmerged lifecycle", () => {
	for (const state of ["opened", "closed", "unknown", null]) {
		const container = render({
			mr: { ...base.mr, state },
			approval: { ...approval, approved: false },
		});

		expect(
			container.querySelector('[data-approval="not-approved"]')?.textContent,
		).toBe("Not approved");
		expect(container.querySelector('[data-lifecycle="merged"]')).toBeNull();
		const approve = container.querySelector<HTMLButtonElement>(
			'button[aria-label="Approve"]',
		);
		expect(approve).not.toBeNull();
		expect(approve?.disabled).toBe(false);
		expect(approve?.getAttribute("aria-describedby")).toBe("approve-tooltip");
	}
	const unavailable = render({
		mr: { ...base.mr, state: "closed" },
		approval: null,
	}).querySelector<HTMLButtonElement>('button[aria-label="Approve"]');
	expect(unavailable?.disabled).toBe(true);
});

test("removes approval control immediately when refreshed MR becomes merged", () => {
	const interactive = renderInteractive();
	expect(
		interactive.container.querySelector('button[aria-label="Unapprove"]'),
	).not.toBeNull();

	act(() => {
		interactive.root.render(
			<MrHeader {...base} mr={{ ...base.mr, state: "merged" }} />,
		);
	});

	expect(
		interactive.container.querySelector('button[aria-label="Unapprove"]'),
	).toBeNull();
	expect(interactive.container.querySelector("#approve-tooltip")).toBeNull();
	expect(
		interactive.container.querySelector('[data-lifecycle="merged"]')
			?.textContent,
	).toBe("Merged");
});

test("renders one combined refresh control and stale warning", () => {
	const container = render({
		freshness: { stale: true },
	});
	const refresh = container.querySelector(
		'button[aria-label="Refresh review and layers"]',
	);
	const sha = container.querySelector("[data-sha-control]");
	const warning = container.querySelector('[data-freshness="stale"]');
	const open = container.querySelector('a[target="_blank"]');

	expect(
		container.querySelectorAll('button[aria-label*="Refresh"]'),
	).toHaveLength(1);
	expect(refresh).not.toBeNull();
	expectBefore(sha, warning);
	expectBefore(warning, open);
	expect(warning?.textContent).toBe("Out of sync");
	expect(warning?.className).toContain("bg-warning/15");
	expect(warning?.className).toContain("text-warning");
	expect(
		container.querySelector('button[aria-label="Sync to latest"]'),
	).toBeNull();
	expect(container.textContent).not.toContain("Regenerate layers after sync");

	expect(
		render({ freshness: { stale: false } }).querySelector(
			'[data-freshness="stale"]',
		),
	).toBeNull();
	expect(
		render({ freshness: null }).querySelector('[data-freshness="stale"]'),
	).toBeNull();
});

test("opens header Settings with accessible label and tooltip", async () => {
	let settingsCalls = 0;
	const rendered = renderInteractive({
		onOpenSettings: () => {
			settingsCalls += 1;
		},
	});
	const button = rendered.container.querySelector<HTMLButtonElement>(
		'button[aria-label="Settings"]',
	);

	expect(button?.getAttribute("title")).toBeNull();
	expect(button?.getAttribute("aria-label")).toBe("Settings");
	await act(async () => {
		document.body.dispatchEvent(
			new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
		);
		button?.focus();
		await Bun.sleep(0);
	});
	expect(
		document.body.querySelector('[data-slot="tooltip-content"]')?.textContent,
	).toBe("Settings");
	act(() => button?.click());
	expect(settingsCalls).toBe(1);
});

test("refresh busy and disabled states reflect combined work", () => {
	const refreshingContainer = render({ refreshing: true });
	const refreshing = refreshingContainer.querySelector<HTMLButtonElement>(
		'button[aria-label="Refresh review and layers"]',
	);
	expect(refreshing?.getAttribute("aria-busy")).toBe("true");
	expect(refreshing?.disabled).toBe(true);

	const layerGenerating = render({
		layerGenerating: true,
	}).querySelector<HTMLButtonElement>(
		'button[aria-label="Refresh review and layers"]',
	);
	expect(layerGenerating?.getAttribute("aria-busy")).toBeNull();
	expect(layerGenerating?.disabled).toBe(true);
});

test("approve action uses state variant and disabled tooltip precedence", () => {
	const approved = render().querySelector<HTMLButtonElement>(
		'button[aria-label="Unapprove"]',
	);
	expect(approved?.textContent).toContain("Unapprove");
	expect(approved?.disabled).toBe(false);

	const notApproved = render({
		approval: { ...approval, approved: false },
	}).querySelector<HTMLButtonElement>('button[aria-label="Approve"]');
	expect(notApproved?.textContent).toContain("Approve");
	expect(notApproved?.disabled).toBe(false);

	const stale = render({
		freshness: { stale: true },
	}).querySelector<HTMLButtonElement>('button[aria-label="Unapprove"]');
	expect(stale?.getAttribute("title")).toBeNull();
});

test("covers approval helper matrix", () => {
	expect(approvalPillLabel(approval, true)).toBeNull();
	expect(approvalPillLabel(null, false)).toBeNull();
	expect(approvalPillLabel(approval, false)).toBe("Approved");
	expect(approveDisabledReason(approval, true, null)).toBe("Loading approval…");
	expect(approveDisabledReason(null, false, null)).toBe("Approval unavailable");
	expect(
		approveDisabledReason({ ...approval, currentUser: null }, false, null),
	).toBe("Cannot determine current user");
	expect(approveDisabledReason(approval, false, "approve")).toBe("Approving…");
	expect(approveDisabledReason(approval, false, "unapprove")).toBe(
		"Unapproving…",
	);
	expect(approveDisabledReason(approval, false, null)).toBeNull();
});

test("covers pure display helpers", () => {
	expect(headerTitle("  Title  ", 42, "gitlab")).toBe("  Title  ");
	expect(headerTitle("", 42, "gitlab")).toBe("!42");
	expect(headerTitle("", 42, "github")).toBe("#42");
	expect(tabTitle("group/project", 42, "gitlab")).toBe("project!42");
	expect(tabTitle("group/r", 42, "github")).toBe("r#42");
	expect(tabTitle("group/project", 42, "github")).toBe("project#42");
	expect(tabTitle("group/sub/project", 7, "gitlab")).toBe("project!7");
	expect(tabTitle("project", 1, "gitlab")).toBe("project!1");
	expect(shortSha(base.headSha)).toBe("12345678");
	expect(shaButtonLabel(base.headSha, false)).toBe("12345678");
	expect(shaButtonLabel(base.headSha, true)).toBe("Copied");
	expect(
		approveTooltip("Approval unavailable", true, base.headSha, false),
	).toBe("Approval unavailable");
	expect(approveTooltip(null, true, base.headSha, false)).toBe(
		"MR out of date — approves 12345678",
	);
	expect(approveTooltip(null, false, base.headSha, true)).toBe("Unapprove");
	expect(filesChangedLabel(0)).toBe("0 files changed");
	expect(filesChangedLabel(1)).toBe("1 file changed");
	expect(filesChangedLabel(3)).toBe("3 files changed");
});
test("keeps SHA copy control centered with adjacent header controls", async () => {
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: {
			writeText: () => Promise.resolve(),
		},
	});
	const rendered = renderInteractive();
	const sha = rendered.container.querySelector<HTMLButtonElement>(
		'button[aria-label="Copy commit sha"]',
	);
	const metadata = sha?.parentElement;
	const actions = rendered.container.querySelector<HTMLButtonElement>(
		'button[aria-label="Refresh review and layers"]',
	)?.parentElement;

	expect(metadata?.className).toContain("inline-flex");
	expect(metadata?.className).toContain("items-center");
	expect(metadata?.className).toContain("leading-none");
	expect(actions?.className).toContain("inline-flex");
	expect(actions?.className).toContain("items-center");
	expect(actions?.className).toContain("leading-none");
	expect(sha?.className).toContain("items-center");
	expect(sha?.className).toContain("leading-none");
	expect(sha?.querySelector("[data-sha-label]")?.textContent).toBe("12345678");
});

test("uses success approval styling without changing destructive unapproval", () => {
	const approve = render({
		approval: { ...approval, approved: false },
	}).querySelector<HTMLButtonElement>('button[aria-label="Approve"]');
	expect(approve?.className).toContain("bg-success");
	expect(approve?.className).toContain("text-success-foreground");
	expect(approve?.className).toContain("hover:bg-success/80");
	expect(approve?.className).not.toContain("dark:bg-success");
	expect(approve?.className).not.toContain("bg-primary");

	const unapprove = render().querySelector<HTMLButtonElement>(
		'button[aria-label="Unapprove"]',
	);
	expect(unapprove?.className).toContain("bg-destructive/10");
	expect(unapprove?.className).toContain("text-destructive");
	expect(unapprove?.className).not.toContain("bg-success");
});

test("keeps approval disabled states and callbacks intact", () => {
	const unavailable = render({
		approval: null,
	}).querySelector<HTMLButtonElement>('button[aria-label="Approve"]');
	expect(unavailable?.disabled).toBe(true);
	expect(unavailable?.getAttribute("aria-describedby")).toBe("approve-tooltip");
	const unavailableTooltip = render({
		approval: null,
	}).querySelector("#approve-tooltip");
	expect(unavailableTooltip?.textContent).toBe("Approval unavailable");

	const loading = render({
		approvalLoading: true,
	}).querySelector<HTMLButtonElement>('button[aria-label="Unapprove"]');
	expect(loading?.disabled).toBe(true);

	const actions: ApprovalAction[] = [];
	const unapproved = renderInteractive({
		approval: { ...approval, approved: false },
		onApprovalAction: (action) => actions.push(action),
	});
	const approve = unapproved.container.querySelector<HTMLButtonElement>(
		'button[aria-label="Approve"]',
	);
	act(() => approve?.click());
	expect(actions).toEqual(["approve"]);
});
