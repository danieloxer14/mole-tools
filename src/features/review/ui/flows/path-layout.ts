import { layoutGraph } from "./graph-layout";
import { flowPaths } from "./groups";
import type { FlowView } from "./model";

/** The same picture in two sizes. The height of a large card comes from its text. */
export const SMALL_PATH = {
	width: 114,
	height: 44,
	overhang: 0,
	margin: 3,
	nodesep: 5,
	edgesep: 5,
	ranksep: 12,
	isPacked: true,
};
export const LARGE_PATH: typeof SMALL_PATH = {
	...SMALL_PATH,
	width: 250,
	height: 120,
	margin: 12,
	nodesep: 14,
	edgesep: 10,
	ranksep: 36,
};

/** The steps of a tab in columns, with the lines between them. */
export function layoutPath(
	tab: FlowView,
	sizes: typeof SMALL_PATH,
	/** Of each card that does not have the height of `sizes`. */
	heights: ReadonlyMap<string, number> = new Map(),
) {
	const { steps, links } = flowPaths(tab);
	return layoutGraph(
		{
			nodes: steps.map(({ id }) => ({
				id,
				height: heights.get(id) || sizes.height,
			})),
			links: links.map((link) => ({
				...link,
				out: "",
				in: "",
				isBothWays: false,
				weight: link.flows.length,
			})),
		},
		sizes,
	);
}

/** The steps of each column of the picture, from left to right. */
export function pathColumns(tab: FlowView): string[][] {
	const { places } = layoutPath(tab, SMALL_PATH);
	const columns = Map.groupBy([...places], ([, { x }]) => Math.round(x));
	return [...columns]
		.toSorted(([a], [b]) => a - b)
		.map(([, column]) =>
			column.toSorted(([, a], [, b]) => a.y - b.y).map(([id]) => id),
		);
}
