import { describe, expect, test } from "bun:test";
import cac from "cac";
import { z } from "zod";
import { applyZodOptions, stripEmptyDoubleDash } from "./cli/options";

describe("CLI option parsing", () => {
	test("detects boolean through Optional + Default wrapping", () => {
		// Real-world schema uses .boolean().optional().default(false)
		const schema = z.object({
			auto: z.boolean().optional().default(false),
			context: z.string().optional(),
		});

		const cli = cac("mole-tools");
		const cmd = cli.command("commit");
		applyZodOptions(cmd, schema);

		// Should work as bare flag (no <value> placeholder)
		const parsed = cli.parse(["bun", "mole-tools", "commit", "--auto"], {
			run: false,
		});
		const args = schema.parse(parsed.options);

		expect(args.auto).toBe(true);
	});
});

test("strips CAC empty double-dash metadata before strict parsing", () => {
	const options: Record<string, unknown> = { "--": [] };
	expect(stripEmptyDoubleDash(options)).toEqual({});

	const extraArgs: Record<string, unknown> = { "--": ["unexpected"] };
	expect(stripEmptyDoubleDash(extraArgs)).toBe(extraArgs);
});
