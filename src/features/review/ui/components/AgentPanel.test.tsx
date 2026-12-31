import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	AgentPanelButton,
	agentActivity,
	agentActivityText,
} from "./AgentPanel";

const chats = [
	{ id: "a", title: "" },
	{ id: "p", title: "", kind: "one-pager" as const },
	{ id: "b", title: "Explain the cache" },
	{ id: "c", title: "Check the tests" },
];

test("sorts every chat of both kinds, with the names the chat switcher uses", () => {
	expect(
		agentActivity(
			chats,
			["p"],
			new Set(["a", "b", "c", "p"]),
			new Set(["c", "p"]),
		),
	).toEqual({
		running: ["One pager, New chat 1"],
		finished: ["New chat 1", "Explain the cache"],
		failed: ["Check the tests"],
	});
});

test("names one chat and counts more", () => {
	expect(
		agentActivityText({ failed: ["x"], finished: ["y", "z"], running: [] }),
	).toBe("Failed: x · 2 answers ready");
});

test("the button tells the state by shape and by name", () => {
	const container = document.createElement("div");
	const render = (
		activity: Parameters<typeof AgentPanelButton>[0]["activity"],
	) => {
		container.innerHTML = renderToStaticMarkup(
			<AgentPanelButton activity={activity} onOpen={() => {}} />,
		);
		return {
			name: container.querySelector("button")?.getAttribute("aria-label"),
			status: container.querySelector('[role="status"]')?.textContent,
			states: [...container.querySelectorAll<SVGElement>("svg")].flatMap(
				(icon) => icon.getAttribute("data-agent-state") ?? [],
			),
		};
	};
	expect(render({ running: [], finished: [], failed: [] })).toEqual({
		name: "Open agent panel",
		status: "",
		states: [],
	});
	expect(render({ running: ["x"], finished: ["y"], failed: ["z"] })).toEqual({
		name: "Open agent panel. Failed: z · Answer ready: y · In progress: x",
		status: "Failed: z · Answer ready: y · In progress: x",
		states: ["running", "finished", "failed"],
	});
});
