import { useCallback, useEffect, useRef, useState } from "react";
import type {
	Build,
	FlowsContent,
	FlowsSnapshot,
	FlowsViewedResponse,
} from "../../flows/schema";
import {
	apiUrl,
	errorMessage,
	postJson,
	requestJson,
	responseErrorMessage,
} from "../api-json";
import { readSseFrames } from "../layer-stream";
import { createProgressWriteQueue } from "../progress-write-queue";

export interface UseFlowsResult {
	/** Null until it is loaded. */
	snapshot: FlowsSnapshot | null;
	/** The saved flows, or else what the running build has. */
	shown: { buildId: string; content: FlowsContent } | null;
	error: string | null;
	/** A build ended, and the user has not looked at it. */
	hasNews: boolean;
	/** Makes flows for the revision of the review, or for the one that a sync gave. */
	create: (syncedRevisionKey?: string) => void;
	/** The Flows prompt can be another one now. */
	reload: () => void;
	/** Ends the build, or closes the message of a failed one. */
	stop: () => void;
	setViewed: (stepIds: readonly string[], viewed: boolean) => void;
	forgetNews: () => void;
}

/** A mark that the server does not have yet. */
interface PendingMark {
	viewed: boolean;
}

function shownContent(snapshot: FlowsSnapshot | null): UseFlowsResult["shown"] {
	const { file = null, build = null } = snapshot ?? {};
	if (file) return { buildId: file.buildId, content: file };
	return build?.status === "running" && build.content
		? { buildId: build.buildId, content: build.content }
		: null;
}

function withViewed(
	snapshot: FlowsSnapshot,
	buildId: string,
	viewed: FlowsContent["viewed"],
): FlowsSnapshot {
	const { file, build } = snapshot;
	if (file?.buildId === buildId)
		return { ...snapshot, file: { ...file, viewed } };
	if (build?.status === "running" && build.buildId === buildId && build.content)
		return {
			...snapshot,
			build: { ...build, content: { ...build.content, viewed } },
		};
	return snapshot;
}

/** Loads the flows, watches a build, and sends the viewed marks. */
export function useFlows(
	token: string,
	enabled: boolean,
	/** The revision of the review. */
	revisionKey: string,
	onViewedFiles: (viewedFiles: string[]) => void,
): UseFlowsResult {
	const [snapshot, setSnapshot] = useState<FlowsSnapshot | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [hasNews, setHasNews] = useState(false);
	const [pending, setPending] = useState<ReadonlyMap<string, PendingMark>>(
		new Map(),
	);
	const [marks] = useState(createProgressWriteQueue);
	const savedMarks = useRef(0);
	/** Ends the last load, with its watch. */
	const loading = useRef<AbortController | null>(null);

	const load = useCallback(async () => {
		loading.current?.abort();
		const controller = new AbortController();
		loading.current = controller;
		const { signal } = controller;
		const read = async (): Promise<FlowsSnapshot> => {
			const marksBefore = savedMarks.current;
			const next = await requestJson<FlowsSnapshot>(token, "/api/flows", {
				signal,
			});
			// A mark that the server saved in the meantime is perhaps not in this answer.
			if (savedMarks.current !== marksBefore && !signal.aborted) return read();
			if (!signal.aborted) setSnapshot(next);
			return next;
		};
		try {
			if ((await read()).build?.status !== "running") return;
			await watchBuild(token, signal, (build) =>
				setSnapshot((current) => current && { ...current, build }),
			);
			const { build, viewedFiles } = await read();
			if (signal.aborted || build !== null) return;
			setHasNews(true);
			onViewedFiles(viewedFiles);
		} catch (reason) {
			if (!signal.aborted) setError(errorMessage(reason));
		}
	}, [token, onViewedFiles]);

	// Another revision can put the flows out of date, so it loads again.
	useEffect(() => {
		if (!enabled || revisionKey === "") return;
		void load();
		return () => loading.current?.abort();
	}, [enabled, revisionKey, load]);

	const act = useCallback(
		async (path: string, body: unknown) => {
			setError(null);
			try {
				await post(token, path, body);
				await load();
			} catch (reason) {
				setError(errorMessage(reason));
			}
		},
		[token, load],
	);
	const shown = shownContent(snapshot);
	const buildId = shown?.buildId;
	const setViewed = useCallback(
		(stepIds: readonly string[], viewed: boolean) => {
			if (buildId === undefined) return;
			setError(null);
			const mark: PendingMark = { viewed };
			setPending((all) => {
				const next = new Map(all);
				for (const id of stepIds) next.set(id, mark);
				return next;
			});
			void marks
				.enqueue(() =>
					postJson<FlowsViewedResponse>(token, "/api/flows/viewed", {
						buildId,
						stepIds,
						viewed,
					}),
				)
				.then((saved) => {
					savedMarks.current++;
					setSnapshot(
						(current) => current && withViewed(current, buildId, saved.viewed),
					);
					onViewedFiles(saved.viewedFiles);
				})
				.catch((reason: unknown) =>
					setError(`The mark was not saved: ${errorMessage(reason)}`),
				)
				.finally(() =>
					// Without the pending mark, the step shows what the server has.
					setPending(
						(all) => new Map([...all].filter(([, each]) => each !== mark)),
					),
				);
		},
		[token, buildId, marks, onViewedFiles],
	);

	return {
		snapshot,
		shown: shown && {
			...shown,
			content: withPending(shown.content, pending),
		},
		error,
		hasNews,
		create: (syncedRevisionKey = revisionKey) =>
			void act("/api/flows/build", { revisionKey: syncedRevisionKey }),
		reload: () => {
			if (enabled) void load();
		},
		stop: () => void act("/api/flows/stop", {}),
		setViewed,
		forgetNews: useCallback(() => setHasNews(false), []),
	};
}

/** The user sees a mark at once. */
function withPending(
	content: FlowsContent,
	pending: ReadonlyMap<string, PendingMark>,
): FlowsContent {
	if (pending.size === 0) return content;
	const viewed = { ...content.viewed };
	for (const [id, mark] of pending)
		if (mark.viewed) viewed[id] ??= "now";
		else delete viewed[id];
	return { ...content, viewed };
}

async function post(
	token: string,
	path: string,
	body: unknown,
	signal?: AbortSignal,
): Promise<Response> {
	const response = await fetch(apiUrl(path, token), {
		method: "POST",
		headers: { "content-type": "application/json", "X-Mole-Token": token },
		body: JSON.stringify(body),
		signal,
	});
	if (!response.ok)
		throw new Error(await responseErrorMessage(response, "Flows"));
	return response;
}

/** Gets each state of the running build. Resolves when it has ended. */
async function watchBuild(
	token: string,
	signal: AbortSignal,
	onBuild: (build: Build) => void,
): Promise<void> {
	let hasEnded = false;
	await readSseFrames(
		await post(token, "/api/flows/observe", {}, signal),
		({ event, data }) => {
			// Only our own server writes these frames.
			if (event === "build") onBuild(data as unknown as Build);
			else if (event === "done") hasEnded = true;
		},
		"The build sent no data",
	);
	if (!hasEnded) throw new Error("The connection to the build was lost");
}
