import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	CODE_COMMAND,
	type CodeAnalysisInput,
} from "../src/features/review/flows/code/process";
import { PAGE_COMMAND } from "../src/features/review/server";

const TIME_LIMIT_MS = 30_000;

/** What does not work in the compiled app, because the build left a file out. */
export async function checkBuild(binary: string): Promise<string[]> {
	const home = await mkdtemp(join(tmpdir(), "mole-tools-build-"));
	try {
		return [
			...(await checkPage(binary, home)),
			...(await checkCodeAnalysis(binary, home)),
		];
	} finally {
		await rm(home, { recursive: true, force: true });
	}
}

async function checkPage(binary: string, home: string): Promise<string[]> {
	const app = Bun.spawn([binary, PAGE_COMMAND], {
		cwd: home,
		env: { PATH: process.env.PATH, HOME: home },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
		timeout: TIME_LIMIT_MS,
	});
	try {
		const { value: line } = await app.stdout.getReader().read();
		return line
			? await missingFiles(new TextDecoder().decode(line).trim())
			: [`The page did not start: ${await new Response(app.stderr).text()}`];
	} finally {
		app.kill();
		await app.exited;
	}
}

/** No steps are enough: the process loads the compiler before it reads its input. */
async function checkCodeAnalysis(
	binary: string,
	home: string,
): Promise<string[]> {
	const worktreePath = resolve(import.meta.dir, "..");
	const head = Bun.spawnSync(["git", "-C", worktreePath, "rev-parse", "HEAD"]);
	const input: CodeAnalysisInput = {
		worktreePath,
		headSha: head.stdout.toString().trim(),
		steps: [],
	};
	const { success, stderr } = Bun.spawnSync([binary, CODE_COMMAND], {
		cwd: home,
		env: { PATH: process.env.PATH, HOME: home },
		stdin: new TextEncoder().encode(JSON.stringify(input)),
		timeout: TIME_LIMIT_MS,
	});
	return success ? [] : [`The code analysis failed: ${stderr}`];
}

/**
 * Follows each script, style and picture from the page, also those that load later, and
 * says which of them the server does not have.
 */
export async function missingFiles(page: string): Promise<string[]> {
	const { origin } = new URL(page);
	const urls = new Set([page]);
	const missing: string[] = [];
	// A set gives also what the loop adds to it.
	for (const url of urls) {
		const response = await fetch(url);
		if (!response.ok) {
			missing.push(
				`${new URL(url).pathname} is not in the app (${response.status})`,
			);
			continue;
		}
		const type = response.headers.get("content-type") ?? "";
		for (const reference of referencesIn(await response.text(), type)) {
			const next = new URL(reference, url);
			if (next.origin === origin) urls.add(next.href);
		}
	}
	return missing;
}

const scripts = new Bun.Transpiler({ loader: "js" });

function referencesIn(text: string, type: string): string[] {
	if (type.includes("javascript"))
		return scripts
			.scanImports(text)
			.map(({ path }) => path)
			.filter((path) => /^\.{0,2}\//.test(path));
	const pattern = type.includes("html")
		? /\s(?:src|href)="([^"]+)"/g
		: type.includes("css")
			? /url\(\s*["']?([^"')]+)/g
			: null;
	return pattern
		? [...text.matchAll(pattern)].map(([, reference = ""]) => reference)
		: [];
}
