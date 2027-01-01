import {
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import {
	type FindLine,
	type FindRender,
	findCountText,
	stepMatchIndex,
} from "../components/find";

/** What the search box of a diff shows and does. */
export interface FindBox {
	inputRef: RefObject<HTMLInputElement | null>;
	query: string;
	setQuery: (query: string) => void;
	/** For example "2/5". Null when no search is active. */
	count: string | null;
	hasMatches: boolean;
	navigate: (direction: 1 | -1) => void;
}

/** The search in one diff. The caller can own the text. */
export function useFind({
	query: givenQuery,
	onQueryChange,
	matchesFor,
	hasShortcut = true,
}: {
	query?: string;
	onQueryChange?: (query: string) => void;
	matchesFor: (query: string) => readonly FindLine[];
	/** Cmd+F goes to this search. Only one on a page can have it. */
	hasShortcut?: boolean;
}): { box: FindBox; render: FindRender } {
	const [ownQuery, setOwnQuery] = useState("");
	const [index, setIndex] = useState(0);
	const [scrollRequest, setScrollRequest] = useState(0);
	const rows = useRef<Map<string, HTMLElement>>(new Map());
	const inputRef = useRef<HTMLInputElement | null>(null);
	const query = givenQuery ?? ownQuery;
	const isActive = query.length > 0;
	const matches = isActive ? matchesFor(query) : [];
	const currentId = matches[index]?.id ?? null;

	const registerRow = useCallback((id: string, el: HTMLElement | null) => {
		if (el) rows.current.set(id, el);
		else rows.current.delete(id);
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: navigation requests intentionally retrigger scrolling for unchanged matches.
	useEffect(() => {
		if (!isActive || !currentId) return;
		rows.current
			.get(currentId)
			?.scrollIntoView({ block: "center", behavior: "smooth" });
	}, [isActive, currentId, scrollRequest]);
	useEffect(() => {
		if (!hasShortcut) return;
		const handler = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
				event.preventDefault();
				inputRef.current?.focus();
				inputRef.current?.select();
			}
		};
		document.addEventListener("keydown", handler);
		return () => document.removeEventListener("keydown", handler);
	}, [hasShortcut]);

	return {
		box: {
			inputRef,
			query,
			setQuery: (next) => {
				if (givenQuery === undefined) setOwnQuery(next);
				onQueryChange?.(next);
				setIndex(0);
			},
			count: findCountText(query, index, matches.length),
			hasMatches: matches.length > 0,
			navigate: (direction) => {
				if (matches.length === 0) return;
				setIndex((current) =>
					stepMatchIndex(current, matches.length, direction),
				);
				setScrollRequest((request) => request + 1);
			},
		},
		render: { query, currentId, registerRow, forceContext: isActive },
	};
}
