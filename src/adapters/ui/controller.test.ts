import { describe, expect, test } from "bun:test";
import { UiController } from "./controller";

describe("UiController", () => {
	test("pause shows the message until it is resolved, and then logs it", async () => {
		const controller = new UiController();
		let notified = 0;
		controller.subscribe(() => {
			notified++;
		});

		const paused = controller.pause("Press Enter to stop.");
		expect(controller.getSnapshot()?.message).toBe("Press Enter to stop.");
		expect(notified).toBe(1);
		controller.getSnapshot()?.resolve();

		await paused;
		expect(controller.getSnapshot()).toBeNull();
		expect(controller.getLogSnapshot()).toEqual([
			{ id: 0, level: "info", text: "Press Enter to stop." },
		]);
	});

	test("pushLog appends entries and notifies subscribers", () => {
		const controller = new UiController();
		let calls = 0;
		controller.subscribe(() => {
			calls++;
		});
		controller.pushLog("info", "hello");
		expect(controller.getLogSnapshot()).toEqual([
			{ id: 0, level: "info", text: "hello" },
		]);
		expect(calls).toBe(1);
	});

	test("unsubscribe stops further notifications", () => {
		const controller = new UiController();
		let calls = 0;
		const unsubscribe = controller.subscribe(() => {
			calls++;
		});
		unsubscribe();
		controller.pushLog("warn", "hi");
		expect(calls).toBe(0);
	});
});
