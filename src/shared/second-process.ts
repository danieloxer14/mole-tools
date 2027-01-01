import { join } from "node:path";
import { isCompiled } from "./is-compiled";

/**
 * Starts this app again with a hidden command, for work that would stop the review server.
 * The command gets `input` on stdin, and answers with `writeAnswer`.
 */
export function startSecondProcess(command: string, input: string) {
	return Bun.spawn([...appCommand(), command], {
		// Bun runs what a `bunfig.toml` in the current folder says, and that can be the repo.
		cwd: "/",
		// Variables such as GIT_DIR and BUN_OPTIONS change what git and Bun do.
		env: { PATH: process.env.PATH, HOME: process.env.HOME },
		stdin: new Blob([input]),
		stdout: "pipe",
		stderr: "pipe",
	});
}

/** `Bun.write` to a pipe can stop in the middle of a large text and never end. */
export function writeAnswer(text: string): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	process.stdout.write(text, () => resolve());
	return promise;
}

/** The compiled app has its code inside. From source, Bun needs the first file. */
const appCommand = (): string[] =>
	isCompiled()
		? [process.execPath]
		: [process.execPath, join(import.meta.dir, "../index.tsx")];
