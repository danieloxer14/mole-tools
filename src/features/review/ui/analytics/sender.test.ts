import { beforeEach, expect, test } from "bun:test";
import type { Observation, Observations } from "../../analytics/observations";
import { Sender } from "./sender";

const seen = (id: string, file = id): Observation => ({
	event: "diff_viewed",
	id,
	at: "2027-01-01T00:00:00.000Z",
	mode: "files",
	flows_view: "single",
	headSha: "head",
	file,
});
let posted: Observations[] = [];
let last: Observations[] = [];
let answer: () => Promise<void> = async () => {};
const open = () =>
	new Sender({
		post: async (body) => {
			posted.push(structuredClone(body));
			await answer();
		},
		postLast: (body) => last.push(body),
		hasFocus: () => true,
	});
const ids = (bodies: Observations[]) =>
	bodies.map(({ observations }) => observations.map(({ id }) => id));
beforeEach(() => {
	posted = [];
	last = [];
	answer = async () => {};
});

test("sends at once, and what belongs together in one request", async () => {
	const sender = open();
	sender.setView({ mode: "files", flowsView: "single" });
	sender.send(seen("1"));
	sender.send(seen("2"));
	expect(posted).toEqual([]);
	await Bun.sleep(5);
	expect(posted).toHaveLength(1);
	expect(posted[0]).toMatchObject({ mode: "files", hasFocus: true });
	expect(ids(posted)).toEqual([["1", "2"]]);
});

test("waits for the answer, and then sends only the last state of an event", async () => {
	const sender = open();
	const { promise, resolve } = Promise.withResolvers<void>();
	answer = () => promise;
	sender.setView({ mode: "files", flowsView: "single" });
	await Bun.sleep(5);
	sender.send(seen("1", "old"));
	sender.send(seen("1", "new"));
	sender.setView({ mode: "flows", flowsView: "single" });
	await Bun.sleep(5);
	expect(posted).toHaveLength(1);
	resolve();
	await Bun.sleep(5);
	expect(posted).toHaveLength(2);
	expect(posted[1]).toMatchObject({
		mode: "flows",
		observations: [{ id: "1", file: "new" }],
	});
});

test("a page that closes also sends what is on its way", async () => {
	const sender = open();
	answer = () => new Promise(() => {});
	sender.setView({ mode: "files", flowsView: "single" });
	sender.send(seen("1"));
	await Bun.sleep(5);
	sender.send(seen("2"));
	sender.sendLast();
	expect(ids(last)).toEqual([["1", "2"]]);
	sender.sendLast();
	expect(last).toHaveLength(2);
});

test("keeps the events of a failed request, and gives up after three", async () => {
	const sender = open();
	answer = () => Promise.reject(new Error("The server is gone"));
	sender.setView({ mode: "files", flowsView: "single" });
	sender.send(seen("1"));
	await Bun.sleep(4_200);
	expect(ids(posted)).toEqual([["1"], ["1"], ["1"]]);
	sender.send(seen("2"));
	sender.setView({ mode: "flows", flowsView: "single" });
	await Bun.sleep(2_100);
	sender.sendLast();
	expect(posted).toHaveLength(3);
	expect(last).toEqual([]);
}, 10_000);
