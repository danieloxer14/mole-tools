import { useEffect, useState } from "react";
import type {
	DashboardAnswer,
	Filter,
} from "../../../analytics/dashboard/model";
import { errorMessage, requestJson } from "../../api-json";

interface Loaded {
	answer: DashboardAnswer | null;
	error: string | null;
	isLoading: boolean;
}

/** Keeps the last answer on the page until the next one is there. */
export function useDashboard(
	token: string,
	filter: Filter,
	/** Another one asks again. */
	version: number,
): Loaded {
	const [loaded, setLoaded] = useState<Loaded>({
		answer: null,
		error: null,
		isLoading: true,
	});
	const body = JSON.stringify(filter);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new version asks again.
	useEffect(() => {
		const controller = new AbortController();
		setLoaded((current) => ({ ...current, isLoading: true }));
		requestJson<DashboardAnswer>(token, "/api/analytics/dashboard", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body,
			signal: controller.signal,
		}).then(
			(answer) => setLoaded({ answer, error: null, isLoading: false }),
			(reason: unknown) => {
				if (!controller.signal.aborted)
					setLoaded((current) => ({
						...current,
						error: errorMessage(reason),
						isLoading: false,
					}));
			},
		);
		return () => controller.abort();
	}, [token, body, version]);
	return loaded;
}
