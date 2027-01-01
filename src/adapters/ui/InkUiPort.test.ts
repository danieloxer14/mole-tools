import { describe, expect, test } from "bun:test";
import { UiController } from "./controller";
import { InkUiPort } from "./InkUiPort";

describe("InkUiPort", () => {
	test("info/warn/error push to the controller log and resolve immediately", async () => {
		const controller = new UiController();
		const ui = new InkUiPort(controller);
		await ui.info("hello");
		await ui.warn("careful");
		await ui.error("boom");
		expect(controller.getLogSnapshot()).toEqual([
			{ id: 0, level: "info", text: "hello" },
			{ id: 1, level: "warn", text: "careful" },
			{ id: 2, level: "error", text: "boom" },
		]);
	});

	test("pause resolves through the controller's current pause", async () => {
		const controller = new UiController();
		const ui = new InkUiPort(controller);
		const promise = ui.pause("Press Enter to continue...");
		expect(controller.getSnapshot()?.message).toBe(
			"Press Enter to continue...",
		);
		controller.getSnapshot()?.resolve();
		await expect(promise).resolves.toBeUndefined();
	});
});
