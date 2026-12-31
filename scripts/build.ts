import tailwind from "bun-plugin-tailwind";

const result = await Bun.build({
	entrypoints: ["./src/index.tsx"],
	target: "bun",
	plugins: [tailwind],
	// Bun reads all of a file before it runs its first line. With the TypeScript compiler
	// in a file of its own, the other commands start as fast as without it.
	splitting: true,
	compile: { target: "bun-darwin-arm64", outfile: "./mole-tools" },
});

if (!result.success) {
	for (const log of result.logs) console.error(String(log));
	process.exit(1);
}
