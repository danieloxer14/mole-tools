import type { Mode } from "../../analytics/events";
import {
	MAX_OBSERVATIONS,
	type Observation,
	type Observations,
} from "../../analytics/observations";

const MAX_FAILURES = 3;
const RETRY_MS = 2_000;

export interface SenderOptions {
	/** Throws when the server did not take it. */
	post: (body: Observations) => Promise<void>;
	/** For a page that closes. Nobody waits for an answer. */
	postLast: (body: Observations) => void;
	hasFocus: () => boolean;
}

/** Sends what the page saw, one request at a time. It gives up after some errors. */
export class Sender {
	private mode: Mode | null = null;
	/** By ID. An event that goes on replaces its last state. */
	private waiting = new Map<string, Observation>();
	private sending = new Map<string, Observation>();
	private isPlanned = false;
	private isSending = false;
	private failures = 0;

	constructor(private readonly options: SenderOptions) {}

	/** The server needs the mode for its own events. */
	setMode(mode: Mode): void {
		this.mode = mode;
		this.plan();
	}

	send(observation: Observation): void {
		if (this.failures >= MAX_FAILURES) return;
		this.waiting.set(observation.id, observation);
		this.plan();
	}

	/** The server stores an ID only once, so what is on its way can go again. */
	sendLast(): void {
		const all = [...new Map([...this.sending, ...this.waiting]).values()];
		this.waiting.clear();
		if (this.mode === null || all.length === 0) return;
		if (this.failures < MAX_FAILURES)
			this.options.postLast(this.body(this.mode, all));
	}

	private plan(ms = 0): void {
		if (this.isPlanned || this.failures >= MAX_FAILURES) return;
		this.isPlanned = true;
		// After the current work, so that what belongs together goes together.
		setTimeout(() => {
			this.isPlanned = false;
			void this.post();
		}, ms);
	}

	private async post(): Promise<void> {
		if (this.isSending || this.mode === null) return;
		this.isSending = true;
		const entries = [...this.waiting];
		this.sending = new Map(entries.slice(0, MAX_OBSERVATIONS));
		this.waiting = new Map(entries.slice(MAX_OBSERVATIONS));
		const { mode } = this;
		try {
			await this.options.post(this.body(mode, [...this.sending.values()]));
			this.failures = 0;
			this.sending.clear();
			if (this.waiting.size > 0 || this.mode !== mode) this.plan();
		} catch {
			this.failures++;
			this.waiting = new Map([...this.sending, ...this.waiting]);
			this.sending.clear();
			if (this.failures < MAX_FAILURES) this.plan(RETRY_MS);
			else this.waiting.clear();
		} finally {
			this.isSending = false;
		}
	}

	private body(mode: Mode, observations: Observation[]): Observations {
		return { mode, hasFocus: this.options.hasFocus(), observations };
	}
}
