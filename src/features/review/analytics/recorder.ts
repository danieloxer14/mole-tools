import { logger } from "../../../core/logger";
import { AnalyticsStore, type EventRow, type PastEvents } from "./store";

/** Makes the row of an event, after the events before it are saved. Null for no event. */
type MakeRow = (past: PastEvents) => EventRow | null;

const WRITE_MS = 1_000;
const MAX_WAITING = 1_000;
const MAX_FAILURES = 5;
const MAX_PAUSE_MS = 30_000;
const LAST_TRIES = 3;
const LAST_PAUSE_MS = 100;

/**
 * Saves the events of this review in the background. Nothing here throws, and no caller
 * waits. So the review goes on when the file cannot be opened, is locked or is full.
 */
export class Recorder {
	private waiting: ((store: AnalyticsStore) => void)[] = [];
	private readonly tasks = new Set<Promise<void>>();
	private store: AnalyticsStore | null = null;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private failures = 0;
	private dropped = 0;
	private isOff = false;
	private writing: Promise<unknown> = Promise.resolve();

	constructor(
		private readonly options: {
			path: string;
			isEnabled: () => Promise<boolean>;
			writeMs?: number;
		},
	) {}

	add(makeRow: MakeRow): void {
		this.change((store) => {
			const row = makeRow(store);
			if (row) store.insert(row);
		});
	}

	/** Changes events that are saved already. */
	change(write: (store: AnalyticsStore) => void): void {
		if (this.isOff) return;
		this.waiting.push(write);
		this.dropOldest();
		this.plan(this.options.writeMs ?? WRITE_MS);
	}

	/** Runs work that an event needs first. It does not start when the feature is off. */
	later(task: () => Promise<void>): void {
		if (this.isOff) return;
		const running = (async () => {
			if (await this.isEnabled()) await task();
		})()
			.catch((error) => logger.warn("review.analytics.skipped", { error }))
			.finally(() => this.tasks.delete(running));
		this.tasks.add(running);
	}

	get path(): string {
		return this.options.path;
	}

	/** False when it gave up on the file. */
	get isRecording(): boolean {
		return !this.isOff;
	}

	/** Saves what waits. After an error, the events go on waiting. */
	async save(): Promise<void> {
		await Promise.all(this.tasks);
		await this.write();
	}

	isEnabled(): Promise<boolean> {
		return this.options.isEnabled().catch(() => false);
	}

	/** Saves the rest. It waits only a moment for another process. */
	async close(): Promise<void> {
		while (this.tasks.size > 0) await Promise.all(this.tasks);
		for (let left = LAST_TRIES; left > 0 && !this.isOff; left--) {
			await this.write();
			if (this.waiting.length === 0) break;
			await Bun.sleep(LAST_PAUSE_MS);
		}
		this.turnOff();
	}

	private plan(ms: number): void {
		if (this.timer !== undefined || this.isOff) return;
		this.timer = setTimeout(() => {
			this.timer = undefined;
			void this.write();
		}, ms);
		// The review can end before this.
		this.timer.unref();
	}

	private write(): Promise<unknown> {
		this.writing = this.writing.then(() => this.writeNow());
		return this.writing;
	}

	private async writeNow(): Promise<void> {
		if (this.waiting.length === 0 || this.isOff) return;
		if (!(await this.isEnabled())) {
			this.waiting = [];
			return;
		}
		const batch = this.waiting;
		this.waiting = [];
		try {
			this.store ??= new AnalyticsStore(this.options.path);
			const { store } = this;
			store.transaction(() => {
				for (const write of batch) {
					try {
						write(store);
					} catch (error) {
						// The file refused it. Or one event is wrong, and the others are good.
						if (isFileError(error)) throw error;
						logger.warn("review.analytics.skipped", { error });
					}
				}
			});
			this.failures = 0;
		} catch (error) {
			this.waiting = [...batch, ...this.waiting];
			this.dropOldest();
			this.failures++;
			const canTryAgain =
				isBusy(error) || (this.store !== null && this.failures < MAX_FAILURES);
			if (!canTryAgain) {
				logger.warn("review.analytics.off", { error });
				this.turnOff();
				return;
			}
			this.plan(
				Math.min(
					(this.options.writeMs ?? WRITE_MS) * 2 ** this.failures,
					MAX_PAUSE_MS,
				),
			);
		}
	}

	private dropOldest(): void {
		const tooMany = this.waiting.length - MAX_WAITING;
		if (tooMany <= 0) return;
		this.waiting = this.waiting.slice(tooMany);
		this.dropped += tooMany;
	}

	private turnOff(): void {
		this.isOff = true;
		clearTimeout(this.timer);
		this.timer = undefined;
		const lost = this.dropped + this.waiting.length;
		if (lost > 0) logger.warn("review.analytics.lost", { events: lost });
		this.waiting = [];
		try {
			this.store?.close();
		} catch (error) {
			logger.warn("review.analytics.close-failed", { error });
		}
		this.store = null;
	}
}

const codeOf = (error: unknown): string =>
	error instanceof Error && "code" in error ? String(error.code) : "";
/** A wrong value has `SQLITE_ERROR`, `SQLITE_MISMATCH` or no code. */
const isFileError = (error: unknown): boolean =>
	/^SQLITE_(?!ERROR|MISMATCH|CONSTRAINT)/.test(codeOf(error));
const isBusy = (error: unknown): boolean =>
	/^SQLITE_(BUSY|LOCKED)/.test(codeOf(error));
