import cac from "cac";
import { loadConfig } from "./adapters/config/loader";
import { runInInk } from "./app";
import { buildContext } from "./core/context";
import { handleError } from "./core/errors";
import { closeLogger, initializeLogger } from "./core/logger";
import { type ReviewArgs, reviewArgs, runReview } from "./features/review";
import { ANALYTICS_COMMAND } from "./features/review/analytics/dashboard/process";
import { CODE_COMMAND } from "./features/review/flows/code/process";
import { PAGE_COMMAND, ReviewServer } from "./features/review/server";
import { APP_VERSION } from "./shared/app-version";

// The second processes of a review. They read no config and start no Ink. What they need is
// loaded here, so that the other starts do not load it.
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

cli
	.command(
		"review <url>",
		"Interactive review of a GitLab merge request or GitHub pull request in a local web UI",
	)
	// The URL after `review` wins over `--url`.
	.option("--url <value>", "Set url")
	.option("--mode <value>", "Review lens: code (default) or plan")
	.option("--no-open", "Do not open a browser")
	.option("--refresh", "Sync to the current head before opening")
	.action(async (url: string, { open, ...options }) => {
		await initializeLogger();
		try {
			let args: ReviewArgs;
			try {
				args = reviewArgs.parse({ ...options, url, noOpen: open === false });
			} catch (e) {
				console.error(e instanceof Error ? e.message : String(e));
				process.exitCode = 1;
				return;
			}
			const config = await loadConfig();
			process.exitCode = await runInInk(async (ui) => {
				try {
					await runReview(buildContext({ config, ui }), args);
					return 0;
				} catch (e) {
					return handleError(e, ui);
				}
			});
		} finally {
			await closeLogger();
		}
	});

cli.help();
// cac does nothing for a command that it does not know, and for no command.
let isReview = false;
cli.addEventListener("command:review", () => {
	isReview = true;
});
cli.parse();
if (!isReview) {
	const [command] = cli.args;
	const asked = cli.options.help || cli.options.version;
	if (command !== undefined) console.error(`Unknown command: ${command}`);
	if (!asked) cli.outputHelp();
	// Without a command, only `mole-tools`, `--help` and `--version` succeed. cac reads the
	// command of `--auto commit` as the value of the option.
	if (command !== undefined || (!asked && process.argv.length > 2))
		process.exitCode = 1;
}
