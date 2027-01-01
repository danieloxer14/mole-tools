import cac from "cac";
import { CONFIG_TEMPLATE, loadConfig } from "./adapters/config/loader";
import { runInInk } from "./app";
import { applyZodOptions, stripEmptyDoubleDash } from "./cli/options";
import { buildContext } from "./core/context";
import { handleError } from "./core/errors";
import { closeLogger, initializeLogger } from "./core/logger";
import { features } from "./core/registry";
import { ANALYTICS_COMMAND } from "./features/review/analytics/dashboard/process";
import { CODE_COMMAND } from "./features/review/flows/code/process";
import { PAGE_COMMAND, ReviewServer } from "./features/review/server";
import { APP_VERSION } from "./shared/app-version";

export { applyZodOptions } from "./cli/options";

// The second processes of a review. They read no config and start no Ink. What they need is
// loaded here, so that no other command loads it.
if (process.argv[2] === CODE_COMMAND) {
	const { runCodeAnalysis } = await import(
		"./features/review/flows/code/main.js"
	);
	await runCodeAnalysis();
	process.exit(0);
}
if (process.argv[2] === ANALYTICS_COMMAND) {
	const { runAnalyticsJob } = await import(
		"./features/review/analytics/dashboard/main"
	);
	await runAnalyticsJob();
	process.exit(0);
}
// `scripts/build.ts` asks it for each file of the page.
if (process.argv[2] === PAGE_COMMAND) {
	console.log(new ReviewServer().start().url);
	await new Promise(() => {});
}
const cli = cac("mole-tools");
cli.version(APP_VERSION);

for (const feature of features) {
	const command = `${feature.name}${(feature.positionals ?? [])
		.map((positional) => ` <${positional}>`)
		.join("")}`;
	const cmd = cli.command(command, feature.description);
	applyZodOptions(cmd, feature.args);
	cmd.action(async (...actionArgs: unknown[]) => {
		await initializeLogger();
		try {
			const lastArg = actionArgs.at(-1);
			const options: Record<string, unknown> =
				lastArg && typeof lastArg === "object"
					? { ...(lastArg as Record<string, unknown>) }
					: {};
			const positionalValues = actionArgs.slice(
				0,
				feature.positionals ? -1 : actionArgs.length - 1,
			);
			for (const [index, name] of (feature.positionals ?? []).entries()) {
				const value = positionalValues[index];
				if (value !== undefined) options[name] = value;
			}
			if (feature.name === "review" && "open" in options) {
				options.noOpen = options.open === false;
				delete options.open;
			}

			let args: unknown;
			try {
				args = feature.args.parse(stripEmptyDoubleDash(options));
			} catch (e) {
				console.error(e instanceof Error ? e.message : String(e));
				process.exitCode = 1;
				return;
			}

			// init writes/overwrites the config template itself (with its own
			// existence check + overwrite confirmation) — loading it here first
			// would race with that and always report "config already exists".
			const config =
				feature.name === "init" ? CONFIG_TEMPLATE : await loadConfig();
			process.exitCode = await runInInk(async (ui) => {
				try {
					const ctx = buildContext({ config, ui });
					await feature.run(ctx, args);
					return 0;
				} catch (e) {
					return handleError(e, ui);
				}
			});
		} finally {
			await closeLogger();
		}
	});
}

cli.help();
cli.parse();
