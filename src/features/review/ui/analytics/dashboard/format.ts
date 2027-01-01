/** How the dashboard writes numbers. */

export const formatNumber = (value: number): string =>
	value.toLocaleString("en-US", { maximumFractionDigits: 1 });

/** A few lines are not zero, and not all. */
export function formatPercent(share: number): string {
	if (share > 0 && share < 0.005) return "under 1%";
	if (share < 1 && share >= 0.995) return "over 99%";
	return `${Math.round(share * 100)}%`;
}

export function formatTime(ms: number): string {
	const seconds = ms / 1_000;
	if (seconds < 59.5) return `${Math.round(seconds)} s`;
	const minutes = seconds / 60;
	if (minutes < 9.95) return `${formatNumber(minutes)} min`;
	const whole = Math.round(minutes);
	if (whole < 60) return `${whole} min`;
	const rest = whole % 60;
	return `${formatNumber(Math.floor(whole / 60))} h${rest ? ` ${rest} min` : ""}`;
}

/** Time for one changed line. */
export function formatPerLine(ms: number): string {
	const seconds = ms / 1_000;
	return seconds < 1
		? `${Number(seconds.toPrecision(1))} s`
		: seconds < 60
			? `${formatNumber(seconds)} s`
			: formatTime(ms);
}

export const formatBytes = (bytes: number): string =>
	bytes < 1_000_000
		? `${Math.max(Math.round(bytes / 1_000), 1)} KB`
		: `${formatNumber(bytes / 1_000_000)} MB`;

export const count = (value: number, one: string, more = `${one}s`): string =>
	`${formatNumber(value)} ${value === 1 ? one : more}`;
