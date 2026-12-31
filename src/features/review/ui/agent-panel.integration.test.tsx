import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import type { Config } from "../../../adapters/config/schema";
import type {
	AgentEvent,
	AgentTurn,
	ReviewAgent,
} from "../../../ports/review-agent";
import { createReviewRoutes } from "../routes";
import { ReviewStateSchema } from "../state";
import { ReviewStore } from "../store";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const token = "agent-panel-token";

class HeldAgent implements ReviewAgent {
	release = Promise.withResolvers<void>();
	async preflight(): Promise<void> {}
	async *run(turn: AgentTurn): AsyncIterable<AgentEvent> {
		yield { kind: "text", delta: "Partial " };
		await this.release.promise;
		if (turn.message.includes("please fail"))
			yield { kind: "error", message: "agent broke" };
		else yield { kind: "text", delta: "answer" };
		yield { kind: "turn_end" };
	}
}

async function waitFor(
	label: string,
	condition: () => boolean,
	timeoutMs = 4_000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		await act(() => Bun.sleep(5));
		if (condition()) return;
	}
	throw new Error(`Timed out waiting for ${label}`);
}

test("the collapsed panel keeps its chat and reports how turns end", async () => {
	// The app boots when main.tsx loads, so it needs a process of its own.
	if (process.env.MOLE_AGENT_PANEL_CHILD !== "1") {
		const child = Bun.spawn(["bun", "test", import.meta.path], {
			env: { ...process.env, MOLE_AGENT_PANEL_CHILD: "1" },
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		});
		const [exitCode, stdout, stderr] = await Promise.all([
			child.exited,
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
		]);
		if (exitCode !== 0) throw new Error(`${stdout}\n${stderr}`);
		return;
	}

	const dir = await mkdtemp(join(tmpdir(), "mole-agent-panel-"));
	const container = document.createElement("div");
	container.innerHTML = '<div id="root"></div>';
	document.body.append(container);
	window.history.replaceState(null, "", `/?t=${token}`);
	const originalFetch = globalThis.fetch;
	const agent = new HeldAgent();
	try {
		const worktreePath = join(dir, "worktree");
		await mkdir(worktreePath, { recursive: true });
		const store = new ReviewStore({
			statePath: join(dir, "review.json"),
			chatPath: join(dir, "chat.ndjson"),
			chatsDir: join(dir, "chats"),
		});
		await store.write(
			ReviewStateSchema.parse({
				version: 1,
				mode: "code",
				mr: {
					host: "gitlab.example.com",
					projectPath: "group/project",
					iid: 42,
					webUrl:
						"https://gitlab.example.com/group/project/-/merge_requests/42",
					title: "Agent panel",
					description: "Review description.",
					sourceBranch: "feature",
					targetBranch: "main",
				},
				revision: {
					headSha: "head",
					mergeBaseSha: "base",
					diffRefs: { baseSha: "base", startSha: "base", headSha: "head" },
					syncedAt: "2026-01-01T00:00:00.000Z",
				},
				worktreePath,
				repoRoot: worktreePath,
				layerStatus: "ready",
				layerError: null,
				layers: [],
			}),
		);
		const saved: Partial<Config>[] = [];
		const routes = createReviewRoutes({
			token,
			store,
			paths: {
				layersDir: join(dir, "layers"),
				promptDir: join(dir, "prompt"),
				layerPath: (runId) => join(dir, "layers", `${runId}.json`),
				promptPath: (turnId) => join(dir, "prompt", `${turnId}.md`),
			},
			diff: [],
			promptSourceDir: join(dir, "prompts"),
			reviewAgent: agent,
			persistConfig: async (partial) => {
				saved.push(partial);
			},
		});
		let holdState: Promise<void> | null = null;
		let heldStates = 0;
		globalThis.fetch = Object.assign(
			async (
				input: Parameters<typeof fetch>[0],
				init?: Parameters<typeof fetch>[1],
			) => {
				const request = new Request(
					input instanceof Request
						? input
						: new URL(String(input), window.location.href),
					init,
				);
				const response = await routes(request);
				if (holdState && new URL(request.url).pathname === "/api/state") {
					heldStates++;
					await holdState;
				}
				return response;
			},
			{ preconnect: originalFetch.preconnect.bind(originalFetch) },
		);

		await act(async () => {
			await import("./main");
		});
		const button = (name: string) =>
			[...container.querySelectorAll<HTMLButtonElement>("button")].find(
				(item) => (item.getAttribute("aria-label") ?? "").startsWith(name),
			);
		const press = (name: string) => {
			const target = button(name);
			if (!target) throw new Error(`No button ${name}`);
			act(() => target.click());
		};
		const mode = () =>
			container
				.querySelector("[data-agent-panel]")
				?.getAttribute("data-agent-panel");
		const composer = () => {
			const element = container.querySelector<HTMLTextAreaElement>(
				'textarea[aria-label="Chat message"]',
			);
			if (!element) throw new Error("Composer is missing");
			return element;
		};
		const type = (value: string) =>
			act(() => {
				Object.getOwnPropertyDescriptor(
					window.HTMLTextAreaElement.prototype,
					"value",
				)?.set?.call(composer(), value);
				composer().dispatchEvent(new window.Event("input", { bubbles: true }));
			});
		const send = (value: string) => {
			type(value);
			act(() =>
				composer()
					.closest("form")
					?.querySelector<HTMLButtonElement>('button[type="submit"]')
					?.click(),
			);
		};
		const iconName = () =>
			button("Open agent panel")?.getAttribute("aria-label") ?? "";

		await waitFor("the docked panel", () => mode() === "docked");
		expect(button("Open agent panel")).toBeUndefined();
		const mounted = composer();

		send("First question");
		press("Collapse agent panel");
		expect(mode()).toBe("collapsed");
		expect(document.activeElement).toBe(button("Open agent panel") ?? null);
		expect(iconName()).toContain("In progress");
		agent.release.resolve();
		await waitFor("the finished state", () =>
			iconName().includes("Answer ready: First question"),
		);

		press("Open agent panel");
		expect(document.activeElement).toBe(mounted);
		expect(container.textContent).toContain("Partial answer");
		press("Collapse agent panel");
		expect(iconName()).toBe("Open agent panel");
		press("Open agent panel");

		agent.release = Promise.withResolvers();
		send("please fail");
		press("Float agent panel");
		expect(mode()).toBe("floating");
		type("next question");
		press("Collapse agent panel");
		agent.release.resolve();
		await waitFor("the failed state", () => iconName().includes("Failed"));

		// A tag opens the panel in the mode it had and leaves the focus alone.
		const focusedBefore = document.activeElement;
		press("Tag whole description");
		expect(mode()).toBe("floating");
		expect(document.activeElement).not.toBe(mounted);
		expect(focusedBefore).not.toBe(mounted);
		expect(composer()).toBe(mounted);
		expect(mounted.value).toBe("next question");
		expect(container.textContent).toContain("MR description (whole)");
		expect(container.textContent).toContain("agent broke");
		await waitFor("the saved layout", () => saved.length === 7);
		expect(saved.at(-1)).toEqual({
			agentPanel: { open: true, floating: true },
		});

		// A state response that is older than a new chat must not drop the chat.
		const stale = Promise.withResolvers<void>();
		holdState = stale.promise;
		send("one more");
		await waitFor("a held state response", () => heldStates > 0);
		press("New chat");
		await waitFor("the new chat", () =>
			Boolean(
				container
					.querySelector('button[aria-label^="Switch chat"]')
					?.textContent?.startsWith("New chat 2"),
			),
		);
		type("typed in the new chat");
		holdState = null;
		stale.resolve();
		await act(() => Bun.sleep(50));
		expect(composer().value).toBe("typed in the new chat");
	} finally {
		agent.release.resolve();
		globalThis.fetch = originalFetch;
		container.remove();
		await rm(dir, { recursive: true, force: true });
	}
});
