const IDLE_MS = 2 * 60_000;
/** A count comes each second. A longer wait means that the computer was asleep. */
const MAX_COUNT_MS = 2_000;

export interface PageSigns {
	/** Goes only forward. */
	now: () => number;
	isVisible: () => boolean;
	hasFocus: () => boolean;
}

/**
 * Counts active time: the page is visible, its window has the focus, and the user did
 * something in the last two minutes.
 */
export class ActiveClock {
	private last: number;
	private lastInput: number;
	private wasInFront: boolean;

	constructor(private readonly page: PageSigns) {
		this.last = page.now();
		this.lastInput = this.last;
		this.wasInFront = this.isInFront();
	}

	/** The active time since the last count. */
	take(): number {
		const now = this.page.now();
		const end = Math.min(now, this.lastInput + IDLE_MS);
		const ms = this.wasInFront
			? Math.min(Math.max(end - this.last, 0), MAX_COUNT_MS)
			: 0;
		this.last = now;
		this.wasInFront = this.isInFront();
		return ms;
	}

	/** Call `take` before, because the time until now was perhaps not active. */
	input(): void {
		this.lastInput = this.page.now();
	}

	private isInFront(): boolean {
		return this.page.isVisible() && this.page.hasFocus();
	}
}
