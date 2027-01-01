import type { UiPort } from "../../src/ports/ui";

export interface TranscriptEntry {
	kind: "info" | "warn" | "error" | "pause";
	text: string;
}

export class FakeUiPort implements UiPort {
	transcript: TranscriptEntry[] = [];

	async info(text: string): Promise<void> {
		this.transcript.push({ kind: "info", text });
	}

	async warn(text: string): Promise<void> {
		this.transcript.push({ kind: "warn", text });
	}

	async error(text: string): Promise<void> {
		this.transcript.push({ kind: "error", text });
	}

	async pause(message: string): Promise<void> {
		this.transcript.push({ kind: "pause", text: message });
	}
}
