import { resolve } from "node:path";
import tailwind from "bun-plugin-tailwind";
import { checkBuild } from "./check-build";

const outfile = resolve(import.meta.dir, "../mole-tools");

const result = await Bun.build({
	// Bun reads all of a file before it runs its first line. With the TypeScript compiler
	// in a file of its own, the other commands start as fast as without it. `splitting`
	// would do this too, but Bun 1.3.14 then leaves a file of the page out of the app.
	entrypoints: ["./src/index.tsx", "./src/features/review/flows/code/main.ts"],
	external: ["*/flows/code/main.js"],
	target: "bun",
	plugins: [tailwind],
	compile: { target: "bun-darwin-arm64", outfile },
});

if (!result.success) {
	for (const log of result.logs) console.error(String(log));
	process.exit(1);
}

const problems = await checkBuild(outfile);
if (problems.length > 0) {
	console.error(`The app is broken. It was built with Bun ${Bun.version}.`);
	for (const problem of problems) console.error(`- ${problem}`);
	process.exit(1);
}
