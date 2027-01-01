import type { UiPort } from "../../ports/ui";
import type { UiController } from "./controller";

export class InkUiPort implements UiPort {
	constructor(private readonly controller: UiController) {}

	async info(text: string): Promise<void> {
		this.controller.pushLog("info", text);
	}

	async warn(text: string): Promise<void> {
		this.controller.pushLog("warn", text);
	}

	async error(text: string): Promise<void> {
		this.controller.pushLog("error", text);
	}

	pause(message: string): Promise<void> {
		return this.controller.pause(message);
	}
}
