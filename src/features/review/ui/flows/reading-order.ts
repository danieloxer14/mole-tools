export interface OrderedStep {
	id: string;
	/** Steps that this step calls, implements or uses. */
	needs: readonly string[];
}

/**
 * The reading order of steps. `steps` is in the order of the agent.
 *
 * 1. Start with the first step that no other step needs.
 * 2. After a step, read the code that it needs. Read the shortest chain first, and
 *    finish a chain before the next one starts.
 * 3. Then go to the next step that nothing needs.
 *
 * The agent's order decides when two steps are equal.
 */
export function readingOrder(steps: readonly OrderedStep[]): string[] {
	const place = new Map(steps.map(({ id }, index) => [id, index]));
	const after = new Map(
		steps.map(({ id, needs }) => [
			id,
			[...new Set(needs)].filter((need) => need !== id && place.has(need)),
		]),
	);
	const isNeeded = new Set([...after.values()].flat());

	const chainLength = (start: string): number => {
		const seen = new Set([start]);
		for (const id of seen)
			for (const next of after.get(id) ?? []) seen.add(next);
		return seen.size;
	};
	const lengths = new Map(steps.map(({ id }) => [id, chainLength(id)]));

	const order = new Set<string>();
	const read = (id: string) => {
		if (order.has(id)) return;
		order.add(id);
		const following = [...(after.get(id) ?? [])].sort(
			(a, b) =>
				(lengths.get(a) ?? 0) - (lengths.get(b) ?? 0) ||
				(place.get(a) ?? 0) - (place.get(b) ?? 0),
		);
		for (const next of following) read(next);
	};
	for (const { id } of steps) if (!isNeeded.has(id)) read(id);
	// Steps that need each other in a circle have no first one.
	for (const { id } of steps) read(id);
	return [...order];
}
