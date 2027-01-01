import {
	type RefObject,
	useCallback,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { type ImportantList, importantList } from "./important-list";
import type { FlowsModel, FlowsStatus } from "./model";
import {
	leaveGroups,
	movePlace,
	type PlaceAction,
	type PlaceContent,
	type PlaceState,
	readPlace,
	savePlace,
	startPlace,
} from "./place";

export interface ImportantView extends ImportantList {
	/** The steps of `reachable` show too. */
	isUnfolded: boolean;
	/** Null when the fold must be open. */
	setUnfolded: ((isUnfolded: boolean) => void) | null;
}

const NOTHING: ImportantList = { first: [], reachable: [], others: 0 };

/** Where the user is, and the list of the last tab, which depends on it. */
export function usePlace({
	buildId,
	model,
	status,
	isBuilding,
	pane,
}: {
	buildId: string;
	model: FlowsModel;
	status: FlowsStatus;
	isBuilding: boolean;
	pane: RefObject<HTMLElement | null>;
}) {
	const [kept, setPlace] = useState<PlaceState | null>(() =>
		readPlace(sessionStorage, buildId, model),
	);
	// The user can turn Grouped flows off while the page is open.
	const saved = useMemo(() => kept && leaveGroups(kept, model), [kept, model]);
	const [wantsUnfolded, setUnfolded] = useState(false);
	const at = saved?.now.at;
	const keptId = at?.tab === "important" ? at.stepId : null;
	const important = useMemo((): ImportantView => {
		// The next flow can have one of these steps.
		const list = isBuilding ? NOTHING : importantList(model, status, keptId);
		const mustUnfold =
			list.first.length === 0 ||
			(keptId !== null && list.reachable.includes(keptId));
		return {
			...list,
			isUnfolded: wantsUnfolded || mustUnfold,
			setUnfolded: mustUnfold ? null : setUnfolded,
		};
	}, [model, status, isBuilding, keptId, wantsUnfolded]);
	// After a reload in the fold, a move to another step must not close it.
	if (keptId !== null && !wantsUnfolded && important.reachable.includes(keptId))
		setUnfolded(true);
	const placeContent = useMemo((): PlaceContent => {
		const { first, reachable, isUnfolded } = important;
		return {
			flows: model.flows,
			steps: model.steps,
			byId: model.byId,
			important: isUnfolded ? [...first, ...reachable] : first,
		};
	}, [model, important]);

	// With no flow, the first step comes with the scores.
	const start = saved ? null : startPlace(placeContent);
	if (start) setPlace(start);
	const place = saved ?? start;

	const latest = useRef({ place, placeContent });
	latest.current = { place, placeContent };
	const move = useCallback(
		(action: PlaceAction) => {
			const { place, placeContent } = latest.current;
			if (!place) return;
			const scroll = pane.current?.scrollTop ?? 0;
			const left = movePlace(place, { type: "scrolled", scroll }, placeContent);
			const next = movePlace(left, action, placeContent);
			// Two moves can come before the next render.
			latest.current.place = next;
			setPlace(next);
		},
		[pane],
	);
	// A layout effect, because the pane is gone when other effects end.
	useLayoutEffect(() => {
		const save = () => {
			const { place } = latest.current;
			if (!place) return;
			const scroll = pane.current?.scrollTop ?? place.now.scroll;
			savePlace(sessionStorage, buildId, {
				...place,
				now: { ...place.now, scroll },
			});
		};
		window.addEventListener("pagehide", save);
		return () => {
			window.removeEventListener("pagehide", save);
			save();
		};
	}, [buildId, pane]);
	return { place, placeContent, important, move };
}
