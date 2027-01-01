import { layout } from "dagre-d3-es/src/dagre/index.js";
import { Graph } from "dagre-d3-es/src/graphlib/index.js";
import type { FlowGraph, GraphLink } from "./flow-graph";

export const NODE_WIDTH = 156;
/** A title of three lines, and the file name. */
export const NODE_HEIGHT = 62;
export const LABEL_HEIGHT = 14;
/** The stop numbers and the folds stand out of a node by this much. */
const OVERHANG = 8;
const MARGIN = 10;
/** The average width of a letter at the size of a label. It only reserves space. */
const LETTER = 5.4;

interface Point {
	x: number;
	y: number;
}

export interface PlacedLink extends GraphLink {
	/** An SVG path from the step that calls to the step that is called. */
	path: string;
	/** The arrowhead at the step that is called. Two when the link goes both ways. */
	arrows: string;
	/** The centre of the label. */
	label: Point;
	labelWidth: number;
}

export interface GraphLayout {
	width: number;
	height: number;
	/** The top left corner of each node. */
	places: ReadonlyMap<string, Point>;
	links: readonly PlacedLink[];
}

/**
 * Callers are on the left, and the code that they need is on the right. Only the shown
 * steps and links change the places, so a step stays where it is when the user opens it.
 */
export function layoutGraph({ nodes, links }: FlowGraph): GraphLayout {
	const graph = new Graph()
		.setGraph({
			rankdir: "LR",
			nodesep: 12,
			edgesep: 3,
			ranksep: 20,
			marginx: MARGIN,
			marginy: MARGIN,
		})
		.setDefaultEdgeLabel(() => ({}));
	for (const { id } of nodes)
		graph.setNode(id, {
			width: NODE_WIDTH + 2 * OVERHANG,
			height: NODE_HEIGHT,
		});
	const widthOf = (link: GraphLink) =>
		Math.ceil(Math.max(link.out.length, link.in.length) * LETTER) + 6;
	for (const link of links)
		graph.setEdge(link.from, link.to, {
			width: widthOf(link),
			height: LABEL_HEIGHT,
			labelpos: "c",
		});
	layout(graph, {});

	const centre = (id: string): Point => graph.node(id);
	const columns = [...new Set(nodes.map(({ id }) => centre(id).x))];
	const edges = links.map((link) => {
		const { points, x, y } = graph.edge(link.from, link.to) as {
			points: Point[];
		} & Point;
		return { link, inner: points.slice(1, -1), label: { x, y } };
	});

	/** Where the lines of one side of a node meet it, from top to bottom. */
	const ends = new Map<
		string,
		{ edge: number; end: "from" | "to"; y: number }[]
	>();
	edges.forEach(({ link, inner }, edge) => {
		for (const end of ["from", "to"] as const) {
			const next = (end === "from" ? inner[0] : inner.at(-1)) ?? { x: 0, y: 0 };
			const side = next.x > centre(link[end]).x ? "right" : "left";
			const key = `${side} ${link[end]}`;
			ends.set(key, [...(ends.get(key) ?? []), { edge, end, y: next.y }]);
		}
	});
	const meets = new Map<string, Point>();
	for (const [key, list] of ends) {
		const [side, id = ""] = key.split(" ");
		const { x, y } = centre(id);
		list
			.sort((a, b) => a.y - b.y || a.edge - b.edge)
			.forEach(({ edge, end }, index) => {
				meets.set(`${edge} ${end}`, {
					x: x + (side === "right" ? NODE_WIDTH / 2 : -NODE_WIDTH / 2),
					y: y + ((index + 1) / (list.length + 1) - 0.5) * (NODE_HEIGHT - 14),
				});
			});
	}

	const { width = 0, height = 0 } = graph.graph() as {
		width?: number;
		height?: number;
	};
	return {
		width,
		height,
		places: new Map(
			nodes.map(({ id }) => {
				const { x, y } = centre(id);
				return [id, { x: x - NODE_WIDTH / 2, y: y - NODE_HEIGHT / 2 }];
			}),
		),
		links: edges.map(({ link, inner, label }, edge) => {
			const from = meets.get(`${edge} from`) ?? centre(link.from);
			const to = meets.get(`${edge} to`) ?? centre(link.to);
			const direction = to.x > from.x ? 1 : -1;
			// A line that passes a column is flat there, so that it does not touch a node.
			const middle = inner.flatMap((point) =>
				columns.some((x) => Math.abs(x - point.x) < 1)
					? [-1, 1].map((at) => ({
							x: point.x + at * direction * (NODE_WIDTH / 2 + OVERHANG),
							y: point.y,
						}))
					: [point],
			);
			return {
				...link,
				path: smooth([from, ...middle, to]),
				arrows:
					arrowhead(to, direction) +
					(link.isBothWays ? arrowhead(from, -direction) : ""),
				label,
				labelWidth: widthOf(link),
			};
		}),
	};
}

function arrowhead({ x, y }: Point, direction: number): string {
	const back = x - 6 * direction;
	return `M${x} ${y}L${back} ${y - 3.5}V${y + 3.5}Z`;
}

/** A line through all points, which is flat at each of them. */
function smooth(points: readonly Point[]): string {
	const at = (value: number) => Math.round(value * 10) / 10;
	return points
		.map(({ x, y }, index) => {
			const before = points[index - 1];
			if (!before) return `M${at(x)} ${at(y)}`;
			const half = at((before.x + x) / 2);
			return `C${half} ${at(before.y)} ${half} ${at(y)} ${at(x)} ${at(y)}`;
		})
		.join("");
}
