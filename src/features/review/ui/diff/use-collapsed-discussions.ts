import { useCallback, useRef, useState } from "react";
import type { DiffComments } from "./types";

export interface CollapsedDiscussions {
	ids: ReadonlySet<string>;
	toggle: (discussionId: string) => void;
	/** Collapses all of them, or expands them when all are collapsed. */
	toggleAll: (discussionIds: readonly string[]) => void;
}

/** Which discussions show only one line. The review keeps the choice. */
export function useCollapsedDiscussions({
	collapsedDiscussionIds: saved = [],
	onCollapsedDiscussionIdsChange: onChange,
}: DiffComments): CollapsedDiscussions {
	const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(saved));
	const latest = useRef(ids);
	const commit = useCallback(
		(next: ReadonlySet<string>) => {
			latest.current = next;
			setIds(next);
			onChange?.([...next]);
		},
		[onChange],
	);
	return {
		ids,
		toggle: (id) => {
			const next = new Set(latest.current);
			if (!next.delete(id)) next.add(id);
			commit(next);
		},
		toggleAll: (all) => {
			const isExpanding = all.every((id) => latest.current.has(id));
			const next = new Set(latest.current);
			for (const id of all)
				if (isExpanding) next.delete(id);
				else next.add(id);
			commit(next);
		},
	};
}
