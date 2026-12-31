import { expect, test } from "bun:test";
import {
	type UnreadChats,
	type UnreadChatsChange,
	updateUnreadChats,
} from "./use-unread-chats";

const none: UnreadChats = { unread: new Set(), endedWhileHidden: new Set() };

function change(patch: Partial<UnreadChatsChange>): UnreadChatsChange {
	return {
		started: [],
		ended: [],
		panelOpen: false,
		activeChatId: "a",
		...patch,
	};
}

test("a turn that ends in the open chat is not news", () => {
	expect(
		updateUnreadChats(none, change({ ended: ["a"], panelOpen: true })),
	).toEqual(none);
});

test("a turn that ends in another chat of the open panel stays unread", () => {
	const next = updateUnreadChats(
		none,
		change({ ended: ["b"], panelOpen: true }),
	);
	expect([...next.unread]).toEqual(["b"]);
	expect([...next.endedWhileHidden]).toEqual([]);
});

test("opening the panel clears the icon and reads only the open chat", () => {
	const hidden = updateUnreadChats(none, change({ ended: ["a", "b"] }));
	expect([...hidden.endedWhileHidden]).toEqual(["a", "b"]);

	const opened = updateUnreadChats(hidden, change({ panelOpen: true }));
	expect([...opened.endedWhileHidden]).toEqual([]);
	expect([...opened.unread]).toEqual(["b"]);

	const collapsed = updateUnreadChats(opened, change({}));
	expect([...collapsed.endedWhileHidden]).toEqual([]);

	const selected = updateUnreadChats(
		opened,
		change({ panelOpen: true, activeChatId: "b" }),
	);
	expect([...selected.unread]).toEqual([]);
});

test("a new turn replaces the news of the last one", () => {
	const hidden = updateUnreadChats(none, change({ ended: ["b"] }));
	expect(updateUnreadChats(hidden, change({ started: ["b"] }))).toEqual(none);
});
