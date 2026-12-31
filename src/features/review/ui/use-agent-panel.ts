import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { AgentPanelLayout } from "../../../adapters/config/schema";
import { errorMessage, postJson, requestJson } from "./api-json";
import { createProgressWriteQueue } from "./progress-write-queue";

export const DEFAULT_AGENT_PANEL_LAYOUT: AgentPanelLayout = {
	open: true,
	floating: false,
};

const SETTINGS_PATH = "/api/settings/agent-panel";

/** Reads the saved layout. A failed read must not keep the review from opening. */
export async function fetchAgentPanelLayout(
	token: string,
): Promise<AgentPanelLayout> {
	try {
		const saved = await requestJson<Partial<AgentPanelLayout>>(
			token,
			SETTINGS_PATH,
		);
		return { ...DEFAULT_AGENT_PANEL_LAYOUT, ...saved };
	} catch {
		return DEFAULT_AGENT_PANEL_LAYOUT;
	}
}

export function useAgentPanel(
	token: string,
	initial: AgentPanelLayout,
	onSaveError: (message: string) => void,
) {
	const [layout, setLayout] = useState(initial);
	const latest = useRef(initial);
	const writes = useRef(createProgressWriteQueue());
	const openButtonRef = useRef<HTMLButtonElement | null>(null);
	const composerRef = useRef<HTMLTextAreaElement | null>(null);
	const focusNext = useRef<"openButton" | "composer" | null>(null);

	const change = useCallback(
		(patch: Partial<AgentPanelLayout>) => {
			const next = { ...latest.current, ...patch };
			latest.current = next;
			setLayout(next);
			void writes.current
				.enqueue(() => postJson(token, SETTINGS_PATH, next))
				.catch((reason: unknown) =>
					onSaveError(`Agent panel layout not saved: ${errorMessage(reason)}`),
				);
		},
		[token, onSaveError],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: focus moves only when the panel opens or collapses.
	useLayoutEffect(() => {
		if (focusNext.current === "composer")
			composerRef.current?.focus({ preventScroll: true });
		if (focusNext.current === "openButton")
			openButtonRef.current?.focus({ preventScroll: true });
		focusNext.current = null;
	}, [layout.open]);

	const show = useCallback(() => {
		focusNext.current = "composer";
		change({ open: true });
	}, [change]);
	const collapse = useCallback(() => {
		focusNext.current = "openButton";
		change({ open: false });
	}, [change]);
	/** Opens the panel for an action elsewhere and leaves the focus there. */
	const reveal = useCallback(() => {
		if (!latest.current.open) change({ open: true });
	}, [change]);
	const toggleFloating = useCallback(
		() => change({ floating: !latest.current.floating }),
		[change],
	);

	return {
		...layout,
		openButtonRef,
		composerRef,
		show,
		collapse,
		reveal,
		toggleFloating,
	};
}
