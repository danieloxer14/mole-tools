import type { CodeSpan, Flow, FlowStop, StepLink } from "./schema";

/** The rules for links and arrows. The server and the page both use this. */

/**
 * The code that each test belongs to: the first code that it tests. A test with no link
 * to code is not here.
 */
export function testHosts(links: readonly StepLink[]): Map<string, string> {
	const testLinks = links.filter(({ kind }) => kind === "tests");
	const tests = new Set(testLinks.map(({ from }) => from));
	const hosts = new Map<string, string>();
	for (const { from, to } of testLinks)
		if (!hosts.has(from) && !tests.has(to)) hosts.set(from, to);
	return hosts;
}

/**
 * How a flow gets to a stop. `call`: the code has this call. `return`: the flow comes back
 * from a call that this stop made. `ai`: the agent joined the two. `none`: nobody found a
 * way. Null for the first stop.
 */
export type Arrival = "call" | "return" | "ai" | "none" | null;

export function arrivals(
	stops: readonly FlowStop[],
	links: readonly StepLink[],
): Arrival[] {
	const calls = links.flatMap((link) =>
		link.source === "code" && link.kind === "calls" ? [link] : [],
	);
	const isSame = (a: CodeSpan, b: CodeSpan) =>
		a.path === b.path && a.line === b.line && a.startColumn === b.startColumn;
	/** A call that can go to several steps does not say where this flow goes. */
	const hasSureCall = (from: string, to: string) =>
		calls.some(
			(call) =>
				call.from === from &&
				call.to === to &&
				!call.proof.marks
					.filter(
						({ from: { path, line } }) =>
							path === call.proof.from.path && line === call.proof.from.line,
					)
					.some((mark) =>
						calls.some(
							({ from: otherFrom, to: otherTo, proof }) =>
								otherFrom === from &&
								otherTo !== to &&
								proof.marks.some((other) => isSame(mark.from, other.from)),
						),
					),
		);
	return stops.map(({ step, way }, index) => {
		const before = stops[index - 1]?.step;
		if (before === undefined) return null;
		const isReturn = stops
			.slice(0, index - 1)
			.some((stop) => stop.step === step);
		if (hasSureCall(before, step)) return "call";
		if (isReturn && hasSureCall(step, before)) return "return";
		return way !== null || areJoined(links, before, step) ? "ai" : "none";
	});
}

/** A test does not say how the program goes from one step to another. */
export const areJoined = (
	links: readonly StepLink[],
	a: string,
	b: string,
): boolean =>
	links.some(
		({ from, to, kind }) =>
			kind !== "tests" &&
			((from === a && to === b) || (from === b && to === a)),
	);

/**
 * A flow with one missing link still shows a way, when it has more good arrows. With two,
 * nothing says that its parts belong together.
 */
export function showsWay(
	{ stops }: Pick<Flow, "stops">,
	links: readonly StepLink[],
): boolean {
	const arrows = arrivals(stops, links).slice(1);
	const gaps = arrows.filter((arrival) => arrival === "none").length;
	return gaps <= 1 && arrows.length > 2 * gaps;
}
