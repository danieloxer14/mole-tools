import { layout } from "dagre-d3-es/src/dagre/index.js";
import { Graph } from "dagre-d3-es/src/graphlib/index.js";
import type { GraphLink, GraphNode } from "./flow-graph";

export const NODE_WIDTH = 156;
/** A title of three lines, and the file name. */
export const NODE_HEIGHT = 62;
export const LABEL_HEIGHT = 14;
/** The stop numbers and the folds stand out of a node by this much. */
const OVERHANG = 8;
const MARGIN = 10;
/** The space for nodes and lines, in pixels. */
interface Sizes {
	width: number;
	height: number;
	overhang: number;
	margin: number;
	nodesep: number;
	edgesep: number;
	ranksep: number;
	/**
	 * The cards of a column are close together, in the same order. This needs less height,
	 * but the lines are less straight.
	 */
	isPacked?: boolean;
}
const GRAPH_SIZES: Sizes = {
	width: NODE_WIDTH,
	height: NODE_HEIGHT,
	overhang: OVERHANG,
	margin: MARGIN,
	nodesep: 12,
	edgesep: 3,
	ranksep: 20,
};
/** The average width of a letter at the size of a label. It only reserves space. */
const LETTER = 5.4;

interface Point {
	x: number;
	y: number;
}

interface LinkPlace {
	/** An SVG path from the step that calls to the step that is called. */
	path: string;
	/** The arrowhead at the step that is called. Two when the link goes both ways. */
	arrows: string;
	/** The centre of the label. */
	label: Point;
	labelWidth: number;
}
export type PlacedLink<Link = GraphLink> = Link & LinkPlace;

export interface GraphLayout<Link = GraphLink> {
	width: number;
	height: number;
	/** The top left corner of each node. */
	places: ReadonlyMap<string, Point>;
	links: readonly PlacedLink<Link>[];
}

/**
 * Callers are on the left, and the code that they need is on the right. Only the shown
 * steps and links change the places, so a step stays where it is when the user opens it.
 */
export function layoutGraph<Link extends GraphLink & { weight?: number }>(
	{
		nodes,
		links,
	}: {
		/** A node with its own height does not use the one of `sizes`. */
		nodes: readonly (Pick<GraphNode, "id"> & { height?: number })[];
		/** A line with more weight is straighter. */
		links: readonly Link[];
	},
	sizes: Sizes = GRAPH_SIZES,
): GraphLayout<Link> {
	const { width: nodeWidth, height: nodeHeight, overhang, margin } = sizes;
	const graph = new Graph()
		.setGraph({
			rankdir: "LR",
			nodesep: sizes.nodesep,
			edgesep: sizes.edgesep,
			ranksep: sizes.ranksep,
			marginx: margin,
			marginy: margin,
		})
		.setDefaultEdgeLabel(() => ({}));
	for (const { id, height = nodeHeight } of nodes)
		graph.setNode(id, { width: nodeWidth + 2 * overhang, height });
	/** Nothing for a line with no words. */
	const widthOf = (link: GraphLink) => {
		const letters = Math.max(link.out.length, link.in.length);
		return letters === 0 ? 0 : Math.ceil(letters * LETTER) + 6;
	};
	for (const link of links)
		graph.setEdge(link.from, link.to, {
			width: widthOf(link),
			height: widthOf(link) === 0 ? 0 : LABEL_HEIGHT,
			labelpos: "c",
			weight: link.weight ?? 1,
		});
	layout(graph, {});

	const centre = (id: string): Point & { height: number } => graph.node(id);
	const columns = [...new Set(nodes.map(({ id }) => centre(id).x))];
	const edges = links.map((link) => {
		const { points, x, y } = graph.edge(link.from, link.to) as {
			points: Point[];
		} & Point;
		const inner = points.slice(1, -1);
		return {
			link,
			// Between two columns, a line of a packed picture needs no point.
			inner: sizes.isPacked
				? inner.filter((point) => isInColumn(point, columns))
				: inner,
			label: { x, y },
		};
	});
	const packedHeight = sizes.isPacked
		? packColumns(
				columns,
				nodes.map(({ id }) => centre(id)),
				edges.flatMap(({ inner }) => inner),
				sizes,
			)
		: null;

	/** Where the lines of one side of a node meet it, from top to bottom. */
	const ends = new Map<
		string,
		{ edge: number; end: "from" | "to"; y: number }[]
	>();
	edges.forEach(({ link, inner }, edge) => {
		for (const end of ["from", "to"] as const) {
			// A packed line between two columns has no point of its own.
			const next =
				(end === "from" ? inner[0] : inner.at(-1)) ??
				centre(end === "from" ? link.to : link.from);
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
					x: x + (side === "right" ? nodeWidth / 2 : -nodeWidth / 2),
					y:
						y +
						((index + 1) / (list.length + 1) - 0.5) *
							(Math.min(centre(id).height, NODE_HEIGHT) - 14),
				});
			});
	}

	const { width = 0, height = 0 } = graph.graph() as {
		width?: number;
		height?: number;
	};
	return {
		width,
		height: packedHeight ?? height,
		places: new Map(
			nodes.map(({ id }) => {
				const { x, y, height } = centre(id);
				return [id, { x: x - nodeWidth / 2, y: y - height / 2 }];
			}),
		),
		links: edges.map(({ link, inner, label }, edge) => {
			const from = meets.get(`${edge} from`) ?? centre(link.from);
			const to = meets.get(`${edge} to`) ?? centre(link.to);
			const direction = to.x > from.x ? 1 : -1;
			// A line that passes a column is flat there, so that it does not touch a node.
			const middle = inner.flatMap((point) =>
				isInColumn(point, columns)
					? [-1, 1].map((at) => ({
							x: point.x + at * direction * (nodeWidth / 2 + overhang),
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

const isInColumn = ({ x }: Point, columns: readonly number[]) =>
	columns.some((column) => Math.abs(column - x) < 1);

/** Moves the nodes and the passing lines of each column together. Gives the new height. */
function packColumns(
	columns: readonly number[],
	nodes: (Point & { height: number })[],
	passing: Point[],
	{ nodesep, edgesep, margin }: Sizes,
): number {
	const stacks = columns.map((column) => {
		const items = [
			...nodes.map((point) => ({ point, size: point.height + nodesep })),
			...passing.map((point) => ({ point, size: edgesep })),
		]
			.filter(({ point }) => isInColumn(point, [column]))
			.sort((a, b) => a.point.y - b.point.y);
		return { items, size: items.reduce((sum, { size }) => sum + size, 0) };
	});
	const height = Math.max(0, ...stacks.map(({ size }) => size));
	for (const { items, size } of stacks) {
		let top = margin + (height - size) / 2;
		for (const item of items) {
			item.point.y = top + item.size / 2;
			top += item.size;
		}
	}
	return height + 2 * margin;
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
