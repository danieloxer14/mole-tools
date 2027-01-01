import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openFlowsPage } from "../../../../../test/fakes/flowsPage";

type Page = ReturnType<typeof openFlowsPage>;

let page: Page;
beforeEach(() => {
	window.sessionStorage.clear();
	page = openFlowsPage();
	// The step "store" has cards, names with one and with two steps, and labels.
	page.key("j");
});
afterEach(() => page.close());

const preview = () =>
	document.querySelector("[data-preview]")?.getAttribute("data-preview") ??
	null;
const shade = () => document.querySelector(".link-shade") !== null;
const list = () => document.querySelector("[role=menu]") !== null;

/** Each way to point at a linked step. It gives the element under the pointer. */
const SOURCES = {
	card: async () => {
		page.pointAt(page.card("clock"));
		return page.card("clock");
	},
	name: async () => {
		const name = page.name("store.ts", 2, "stamp");
		page.pointAt(name);
		return name;
	},
	label: async () => {
		// One linked step, so the label opens no list.
		page.press(page.card("button"));
		const label = page.label("button.ts", 1);
		page.pointAt(label);
		return label;
	},
	option: async () => {
		page.press(page.name("store.ts", 1, "save"));
		await page.wait(10);
		const option = page.find("[role=menuitem]", "Step menu");
		page.pointAt(option);
		return option;
	},
};
const LONG_ENOUGH = 540;

/** Each way to another step. A list takes the keys, as each open menu does. */
const MOVES: Record<string, (source: HTMLElement) => void> = {
	"a press on it": (source) => page.press(source),
	"another card": () =>
		page.press(page.find("[data-card]:not(:has([data-came-from]))")),
	Next: () => page.press(page.find("[aria-keyshortcuts=J]")),
	"Viewed, next": () => page.press(page.find("button", "Viewed, next")),
	Previous: () => page.press(page.find("[aria-keyshortcuts=K]")),
	Back: () => page.press(page.find("button", "Back")),
	"a stop": () =>
		page.press(page.find("ol[aria-label^='Stops'] button", "At text")),
	"a tab": () => page.press(page.find("[role=tab]", "Choose")),
};
const KEYS = ["j", "k", "n", "b"];

describe("the preview and its dark layer end with each move", () => {
	for (const [name, pointAt] of Object.entries(SOURCES)) {
		for (const [move, go] of Object.entries(MOVES))
			test(`${name}: ${move}`, async () => {
				const source = await pointAt();
				await page.wait(LONG_ENOUGH);
				expect([preview() !== null, shade()]).toEqual([true, true]);
				const before = page.step();
				go(source);
				await page.wait(10);
				expect([preview(), shade(), list()]).toEqual([null, false, false]);
				if (move !== "Previous" && move !== "Next")
					expect(page.step()).not.toBe(before);
			});
		if (name === "option") continue;
		for (const key of KEYS)
			test(`${name}: the key ${key}`, async () => {
				await pointAt();
				await page.wait(LONG_ENOUGH);
				expect(preview()).not.toBeNull();
				page.key(key);
				expect([preview(), shade()]).toEqual([null, false]);
			});
	}
});

test.each(
	Object.entries(SOURCES),
)("%s: a move before the preview opens nothing later", async (_, pointAt) => {
	await pointAt();
	await page.wait(100);
	page.press(page.find("[role=tab]", "Choose"));
	await page.wait(LONG_ENOUGH);
	expect([preview(), shade()]).toEqual([null, false]);
});

test("a card that comes under a pointer that is still opens nothing", async () => {
	const card = page.card("clock");
	page.pointer("pointermove", document.body, { clientX: 40, clientY: 50 });
	page.pointer("pointerover", card, { clientX: 40, clientY: 50 });
	await page.wait(LONG_ENOUGH);
	expect(preview()).toBeNull();
	page.leave(card);
	page.pointer("pointerover", card, { clientX: 41, clientY: 50 });
	await page.wait(LONG_ENOUGH);
	expect(preview()).toBe("clock");
});

test.each([
	["card", () => page.card("clock"), () => page.card("text")],
	[
		"name",
		() => page.name("store.ts", 2, "stamp"),
		() => page.name("store.ts", 2, "clean"),
	],
] as const)("from one %s to the next, the second one also opens", async (_, one, next) => {
	page.pointAt(one());
	await page.wait(LONG_ENOUGH);
	expect(preview()).toBe("clock");
	page.leave(one());
	page.pointAt(next());
	await page.wait(LONG_ENOUGH);
	expect(preview()).toBe("text");
});

test("it goes away with the view", async () => {
	await SOURCES.card();
	await page.wait(LONG_ENOUGH);
	expect(preview()).toBe("clock");
	page.close();
	expect([preview(), shade()]).toEqual([null, false]);
});

test("it stays while the pointer is in it, and closes after a leave, a scroll and Escape", async () => {
	const name = await SOURCES.name();
	await page.wait(LONG_ENOUGH);
	page.leave(name);
	page.pointAt(page.find("[data-preview]"));
	await page.wait(300);
	expect(preview()).toBe("clock");
	page.leave(page.find("[data-preview]"));
	await page.wait(300);
	expect(preview()).toBeNull();

	for (const close of [
		() => page.key("Escape"),
		() =>
			page.pointer("scroll", page.find("[aria-label='Open step']"), {
				bubbles: false,
			}),
	]) {
		await SOURCES.name();
		await page.wait(LONG_ENOUGH);
		expect(preview()).toBe("clock");
		close();
		await page.wait(1);
		expect([preview(), shade()]).toEqual([null, false]);
	}
});

test("with a list, Escape closes the preview first, and another option changes it", async () => {
	await SOURCES.option();
	await page.wait(LONG_ENOUGH);
	expect(preview()).toBe("menu");
	page.pointAt(page.find("[role=menuitem]", "Step button"));
	await page.wait(200);
	expect(preview()).toBe("button");
	page.key("Escape");
	expect([preview(), shade(), list()]).toEqual([null, false, true]);
	page.key("Escape", page.find("[role=menu]"));
	await page.wait(20);
	expect(list()).toBe(false);
});

test("a name with more steps, a drag and a pointer that passes open no preview", async () => {
	page.pointAt(page.name("store.ts", 1, "save"));
	await page.wait(LONG_ENOUGH);
	expect(preview()).toBeNull();
	const name = page.name("store.ts", 2, "stamp");
	page.pointer("pointerover", name);
	page.pointer("pointermove", name, { buttons: 1 });
	await page.wait(LONG_ENOUGH);
	expect(preview()).toBeNull();
	page.pointAt(name);
	page.leave(name);
	await page.wait(LONG_ENOUGH);
	expect(preview()).toBeNull();
});
