import { Box, Static, Text, useInput } from "ink";
import { useSyncExternalStore } from "react";
import type { LogEntry, Pause, UiController } from "./controller";

const LEVEL_COLORS: Record<LogEntry["level"], string> = {
	info: "white",
	warn: "yellow",
	error: "red",
};

function PauseView({ pause }: { pause: Pause }) {
	useInput((_input, key) => {
		if (key.return) pause.resolve();
	});
	return <Text color="gray">{pause.message}</Text>;
}

export function UiHost({ controller }: { controller: UiController }) {
	const pause = useSyncExternalStore(
		controller.subscribe,
		controller.getSnapshot,
	);
	const log = useSyncExternalStore(
		controller.subscribe,
		controller.getLogSnapshot,
	);

	// Ink normally redraws the complete tree in place. Static keeps completed
	// output out of that redraw, so the terminal can retain it in scrollback.
	return (
		<Box flexDirection="column">
			<Static items={log}>
				{(entry) => (
					<Text key={entry.id} color={LEVEL_COLORS[entry.level]}>
						{entry.text}
					</Text>
				)}
			</Static>
			{pause ? <PauseView pause={pause} /> : null}
		</Box>
	);
}
