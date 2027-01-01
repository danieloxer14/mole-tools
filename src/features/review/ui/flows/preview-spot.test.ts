import { describe, expect, test } from "bun:test";
import {
	type Box,
	placeIn,
	roomIn,
	spotForCard,
	spotForLine,
} from "./preview-spot";

const box = (
	left: number,
	top: number,
	width: number,
	height: number,
): Box => ({ left, top, right: left + width, bottom: top + height });
const pane = box(300, 100, 800, 700);
const line = (top: number, height = 20) => box(300, top, 800, height);
const name = (top: number) => box(500, top, 60, 20);

describe("a name or a label", () => {
	test("is where there is more space, and never on the line", () => {
		const high = spotForLine(pane, line(200), name(200), null);
		expect(high).toMatchObject({
			from: "top",
			free: { top: 224, bottom: 792 },
		});
		const low = spotForLine(pane, line(600), name(600), null);
		expect(low).toMatchObject({
			from: "bottom",
			free: { top: 108, bottom: 596 },
		});
		expect(placeIn(low, { width: 500, height: 100 })).toEqual({
			left: 500,
			top: 496,
		});
	});

	test("moves to the left when it has no space at the right, with its full width", () => {
		const spot = spotForLine(pane, line(200), name(200), null);
		expect(roomIn(spot).width).toBe(784);
		expect(placeIn(spot, { width: 784, height: 100 }).left).toBe(308);
	});
});

describe("with an open list", () => {
	const at = (top: number, list: Box) =>
		spotForLine(pane, line(top), name(top), list);

	test("it is directly below the list, with the full width", () => {
		const spot = at(200, box(500, 224, 384, 180));
		expect(spot).toMatchObject({ from: "top", free: { top: 408 } });
		expect(roomIn(spot).width).toBe(784);
	});

	test("a list that starts on the second row of its line is still below it", () => {
		const list = box(500, 224, 384, 180);
		const spot = spotForLine(pane, line(200, 40), name(200), list);
		expect(spot.free.top).toBe(408);
	});

	test("with too little height below the list, it is above the line", () => {
		const spot = at(450, box(500, 474, 384, 180));
		expect(spot).toMatchObject({ from: "bottom", free: { bottom: 446 } });
	});

	test("it is beside the list only when both places are too low", () => {
		const small = box(300, 100, 900, 400);
		const list = box(300, 254, 384, 180);
		const spot = spotForLine(small, line(230), name(230), list);
		expect(spot).toMatchObject({ from: "top", free: { left: 684, top: 254 } });
	});
});

describe("a card", () => {
	const left = box(20, 300, 260, 120);

	test("has its preview beside it, above or below the linked line", () => {
		const spot = spotForCard(pane, left, [line(200)]);
		expect(spot.free).toMatchObject({ top: 224, bottom: 792 });
		expect(placeIn(spot, { width: 500, height: 200 })).toEqual({
			left: 308,
			top: 300,
		});
		const right = spotForCard(pane, box(1120, 300, 260, 120), [line(200)]);
		expect(placeIn(right, { width: 500, height: 200 }).left).toBe(592);
	});

	test("has the full height when no linked line is in sight, or its space is too low", () => {
		expect(roomIn(spotForCard(pane, left, [])).height).toBe(684);
		const low = box(300, 100, 800, 380);
		expect(roomIn(spotForCard(low, left, [line(280)])).height).toBe(364);
	});

	test("covers no linked line when the step has more of them", () => {
		const free = (...tops: number[]) =>
			spotForCard(
				pane,
				left,
				tops.map((top) => line(top)),
			).free;
		expect(free(200, 300)).toMatchObject({ top: 324, bottom: 792 });
		expect(free(150, 700)).toMatchObject({ top: 174, bottom: 696 });
	});
});
