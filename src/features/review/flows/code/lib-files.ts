import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * The types of the language itself, such as Array and Promise. Used as a macro,
 * so the compiled app contains them. The types of the page are 2 MB and give no
 * links between steps.
 */
export function readLibFiles(): Record<string, string> {
	const folder = dirname(Bun.resolveSync("typescript", import.meta.dir));
	return Object.fromEntries(
		readdirSync(folder)
			.filter((name) => /^lib\.(es|decorators).*\.d\.ts$/.test(name))
			.filter((name) => !name.endsWith(".full.d.ts"))
			.map((name) => [name, readFileSync(join(folder, name), "utf8")]),
	);
}
