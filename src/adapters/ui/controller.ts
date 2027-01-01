export interface LogEntry {
	id: number;
	level: "info" | "warn" | "error";
	text: string;
}

export interface Pause {
	message: string;
	resolve: () => void;
}

export class UiController {
	current: Pause | null = null;
	log: LogEntry[] = [];

	private listeners = new Set<() => void>();

	subscribe = (fn: () => void): (() => void) => {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	};

	getSnapshot = (): Pause | null => this.current;
	getLogSnapshot = (): LogEntry[] => this.log;

	/** The message stays in the log after the user resumes. */
	pause(message: string): Promise<void> {
		return new Promise((resolve) => {
			this.current = {
				message,
				resolve: () => {
					this.current = null;
					this.pushLog("info", message);
					resolve();
				},
			};
			this.emit();
		});
	}

	private nextLogId = 0;

	pushLog(level: LogEntry["level"], text: string): void {
		this.log = [...this.log, { id: this.nextLogId++, level, text }];
		this.emit();
	}

	private emit(): void {
		for (const listener of this.listeners) listener();
	}
}
