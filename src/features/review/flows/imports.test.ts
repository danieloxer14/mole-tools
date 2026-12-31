import { expect, test } from "bun:test";
import { join, relative } from "node:path";
import { Glob } from "bun";

const REVIEW = join(import.meta.dir, "..");
const SHARED = ["flows/links", "flows/schema", "flows/step-lines"];

/** Each import of the files, as `file -> target`, with paths from the review folder. */
async function importsOf(folder: string) {
	const found: { file: string; target: string }[] = [];
	for await (const path of new Glob("**/*.{ts,tsx}").scan(
		join(REVIEW, folder),
	)) {
		if (/\.test\.tsx?$/.test(path)) continue;
		const file = join(folder, path);
		const text = await Bun.file(join(REVIEW, file)).text();
		for (const [, name = ""] of text.matchAll(
			/(?:\bfrom|\bimport|\bimport\()\s*"([^"]+)"/g,
		))
			found.push({
				file,
				target: name.startsWith(".")
					? relative(REVIEW, join(REVIEW, file, "..", name))
					: name,
			});
	}
	return found;
}

test("the page takes only the shared files of flows, and they take no server code", async () => {
	const page = await importsOf("ui");
	const fromFlows = page
		.map(({ target }) => target)
		.filter((target) => target.startsWith("flows/"));
	expect([...new Set(fromFlows)].sort()).toEqual(SHARED);
	const shared = (await importsOf("flows")).filter(({ file }) =>
		SHARED.includes(file.replace(/\.ts$/, "")),
	);
	expect(
		shared.filter(
			({ target }) => target.startsWith("node:") || target === "bun",
		),
	).toEqual([]);
	expect(
		shared.filter(
			({ target }) => target.startsWith("flows/") && !SHARED.includes(target),
		),
	).toEqual([]);
});

test("flows on the server takes nothing from the page, and only its code folder takes the compiler", async () => {
	const server = await importsOf("flows");
	expect(server.filter(({ target }) => target.startsWith("ui/"))).toEqual([]);
	const compiler = server.filter(({ target }) => target === "typescript");
	expect(compiler.length).toBeGreaterThan(0);
	expect(
		compiler.filter(({ file }) => !file.startsWith("flows/code/")),
	).toEqual([]);
	// The server starts the second process, but never loads what the process does.
	expect(
		server.filter(
			({ file, target }) =>
				!file.startsWith("flows/code/") &&
				target.startsWith("flows/code/") &&
				target !== "flows/code/process",
		),
	).toEqual([]);
});
