import { useLayoutEffect, useRef, useState } from "react";

export interface UnreadChats {
	/** Chats whose last turn ended while they were not on screen. */
	unread: ReadonlySet<string>;
	/** The part of `unread` that ended since the panel was last open. */
	endedWhileHidden: ReadonlySet<string>;
}

export interface UnreadChatsChange {
	started: readonly string[];
	ended: readonly string[];
	panelOpen: boolean;
	activeChatId: string | null;
}

const NO_UNREAD_CHATS: UnreadChats = {
	unread: new Set(),
	endedWhileHidden: new Set(),
};

export function updateUnreadChats(
	current: UnreadChats,
	{ started, ended, panelOpen, activeChatId }: UnreadChatsChange,
): UnreadChats {
	const unread = new Set(current.unread);
	const endedWhileHidden = new Set(current.endedWhileHidden);
	for (const id of started) {
		unread.delete(id);
		endedWhileHidden.delete(id);
	}
	for (const id of ended) {
		unread.add(id);
		endedWhileHidden.add(id);
	}
	if (panelOpen) {
		endedWhileHidden.clear();
		if (activeChatId !== null) unread.delete(activeChatId);
	}
	return { unread, endedWhileHidden };
}

/** Tracks turns that end out of sight, for every chat of the review. */
export function useUnreadChats(
	busyChatIds: readonly string[],
	panelOpen: boolean,
	activeChatId: string | null,
) {
	const [chats, setChats] = useState(NO_UNREAD_CHATS);
	const previouslyBusy = useRef<ReadonlySet<string>>(new Set());
	// Chat ids never contain a space (CHAT_ID_PATTERN).
	const busyKey = busyChatIds.join(" ");

	useLayoutEffect(() => {
		const busy = new Set(busyKey.split(" ").filter(Boolean));
		const previous = previouslyBusy.current;
		previouslyBusy.current = busy;
		const started = [...busy].filter((id) => !previous.has(id));
		const ended = [...previous].filter((id) => !busy.has(id));
		setChats((current) =>
			updateUnreadChats(current, { started, ended, panelOpen, activeChatId }),
		);
	}, [busyKey, panelOpen, activeChatId]);

	return chats;
}
