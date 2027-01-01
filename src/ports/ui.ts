export interface UiPort {
	info(text: string): Promise<void>;
	warn(text: string): Promise<void>;
	error(text: string): Promise<void>;
	/** Shows the message and resolves when the user presses Enter. */
	pause(message: string): Promise<void>;
}
