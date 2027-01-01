/** Runs tasks one after the other, also when one fails. */
export function createQueue(): <T>(task: () => Promise<T>) => Promise<T> {
	let last: Promise<unknown> = Promise.resolve();
	return (task) => {
		const next = last.then(task, task);
		last = next.catch(() => undefined);
		return next;
	};
}
