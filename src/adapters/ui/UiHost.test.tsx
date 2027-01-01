import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { render } from "ink";
import { UiController } from "./controller";
import { UiHost } from "./UiHost";

function terminalStream(): PassThrough & {
	isTTY: boolean;
	setRawMode: () => void;
	ref: () => void;
	unref: () => void;
} {
	const stream = new PassThrough() as PassThrough & {
		isTTY: boolean;
		setRawMode: () => void;
		ref: () => void;
		unref: () => void;
	};
	stream.isTTY = true;
	stream.setRawMode = () => {};
	stream.ref = () => {};
	stream.unref = () => {};
	return stream;
}

async function flushInput(): Promise<void> {
	await new Promise<void>((resolve) => setImmediate(resolve));
}

describe("UiHost", () => {
	test("shows the log and resumes a pause when the user presses Enter", async () => {
		const controller = new UiController();
		const stdin = terminalStream();
		const stdout = terminalStream();
		const chunks: string[] = [];
		stdout.on("data", (chunk) => chunks.push(String(chunk)));
		const app = render(<UiHost controller={controller} />, {
			stdin: stdin as never,
			stdout: stdout as never,
			stderr: terminalStream() as never,
			debug: true,
		});

		controller.pushLog("info", "Review URL: http://localhost:1");
		const paused = controller.pause("Press Enter to stop.");
		await app.waitUntilRenderFlush();
		await flushInput();
		expect(chunks.join("")).toContain("Review URL: http://localhost:1");
		expect(chunks.join("")).toContain("Press Enter to stop.");
		stdin.write("\r");
		stdin.emit("readable");

		await paused;
		app.unmount();
	});
});
