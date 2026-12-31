import type {
	AgentEvent,
	AgentTurn,
	ReviewAgent,
} from "../../ports/review-agent";

import { type AgentEffort, assertAgentEffort } from "./effort";
import { type AgentExec, defaultAgentExec } from "./exec";
import {
	diagnostic,
	errorMessage,
	type JsonRecord,
	malformed,
	nestedMessage,
	parseJson,
	preflight,
	resolveAgentConfig,
	resolveScopedReadDir,
	resolveScopedWritePaths,
	SCOPED_READ_PATH_ERROR,
	SCOPED_WRITE_PATH_ERROR,
} from "./shared";

export interface CodexAgentOptions {
	binary?: string;
	model?: string;
	effort?: AgentEffort;
	exec?: AgentExec;
}

function tomlBasicString(text: string): string {
	let result = '"';
	for (const character of text.toWellFormed()) {
		switch (character) {
			case "\\":
				result += "\\\\";
				break;
			case '"':
				result += '\\"';
				break;
			case "\b":
				result += "\\b";
				break;
			case "\t":
				result += "\\t";
				break;
			case "\n":
				result += "\\n";
				break;
			case "\f":
				result += "\\f";
				break;
			case "\r":
				result += "\\r";
				break;
			default: {
				const codePoint = character.codePointAt(0);
				if (
					codePoint !== undefined &&
					((codePoint >= 0 && codePoint <= 0x1f) || codePoint === 0x7f)
				) {
					result += `\\u${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
				} else {
					result += character;
				}
			}
		}
	}
	return `${result}"`;
}

const IGNORED_ITEM_TYPES: Record<string, true> = {
	error: true,
	function_call_output: true,
	hook_prompt: true,
	reasoning: true,
	sub_agent_activity: true,
	todo_list: true,
};

function isIgnoredItem(item: JsonRecord, itemType: string): boolean {
	if (IGNORED_ITEM_TYPES[itemType]) return true;
	// "exec" only wraps other tools, and Codex reports those as their own items.
	return itemType === "tool_call" && item.tool === "exec";
}

function codexToolName(item: JsonRecord, itemType: string): string | null {
	const tool =
		typeof item.tool === "string" && item.tool.length > 0 ? item.tool : null;
	switch (itemType) {
		case "command_execution":
			return "bash";
		case "mcp_tool_call":
			return tool ?? "mcp";
		case "tool_call":
			return tool ?? "tool";
		case "web_search":
			return "web_search";
		case "collab_tool_call":
			return tool ?? "collab";
		default:
			return null;
	}
}

function mapCodexEvent(
	value: JsonRecord,
	state: { textEmitted: boolean },
): AgentEvent | null {
	const type = value.type;
	if (typeof type !== "string") return diagnostic("Codex", null, value);

	switch (type) {
		case "thread.started": {
			const threadId = value.thread_id;
			if (typeof threadId !== "string" || threadId.length === 0) {
				return malformed("Codex", "thread.started requires a string thread_id");
			}
			return { kind: "session", sessionId: threadId };
		}
		case "turn.started":
		case "item.updated":
			return null;
		case "item.started":
		case "item.completed": {
			const rawItem = value.item;
			if (
				rawItem === null ||
				typeof rawItem !== "object" ||
				Array.isArray(rawItem)
			) {
				return malformed("Codex", "item event requires an item object");
			}
			const item = rawItem as JsonRecord;
			const itemType = item.type;
			if (typeof itemType !== "string") return diagnostic("Codex", null, value);
			if (isIgnoredItem(item, itemType)) return null;

			const started = type === "item.started";
			const name = codexToolName(item, itemType);
			if (name !== null) {
				state.textEmitted = false;
				return { kind: "tool", name, phase: started ? "start" : "end" };
			}
			if (itemType === "agent_message") {
				if (started) return null;
				if (typeof item.text !== "string") {
					return malformed("Codex", "agent_message requires string text");
				}
				const delta = state.textEmitted ? `\n\n${item.text}` : item.text;
				state.textEmitted = true;
				return { kind: "text", delta };
			}
			if (itemType === "file_change") {
				if (started) return null;
				state.textEmitted = false;
				return { kind: "tool", name: "apply_patch", phase: "end" };
			}
			return diagnostic("Codex", itemType, value);
		}
		case "turn.completed":
			return { kind: "turn_end" };
		case "turn.failed":
			return {
				kind: "error",
				message:
					nestedMessage(value.error, ["message", "error", "detail"]) ??
					"Codex turn failed",
			};
		default:
			return diagnostic("Codex", type, value);
	}
}

export class CodexAgentAdapter implements ReviewAgent {
	private readonly execFn: AgentExec;
	private readonly binary: string;
	private readonly effort?: AgentEffort;
	private readonly model?: string;
	readonly supportsScopedWrites = true;

	constructor(
		execOrOptions: AgentExec | CodexAgentOptions = defaultAgentExec,
		options: CodexAgentOptions = {},
	) {
		const config = resolveAgentConfig(execOrOptions, options, "codex");
		this.execFn = config.execFn;
		this.binary = config.binary;
		this.model = config.model;
		if (config.effort !== undefined)
			assertAgentEffort("codex", config.effort, config.model);
		this.effort = config.effort;
	}

	async preflight(): Promise<void> {
		return preflight(this.execFn, this.binary);
	}

	async *run(turn: AgentTurn): AsyncIterable<AgentEvent> {
		if (turn.signal?.aborted) return;

		let systemPrompt: string;
		try {
			systemPrompt = await Bun.file(turn.systemPromptFile).text();
		} catch (error) {
			if (turn.signal?.aborted) return;
			yield { kind: "error", message: errorMessage(error) };
			yield { kind: "turn_end" };
			return;
		}
		const directoryWrite = turn.writeScope === "directory";
		const scopedPaths = directoryWrite
			? resolveScopedWritePaths(turn.cwd, turn.writeDir)
			: null;
		if (directoryWrite && !scopedPaths) {
			yield {
				kind: "error",
				message: SCOPED_WRITE_PATH_ERROR,
			};
			yield { kind: "turn_end" };
			return;
		}
		const readPaths =
			turn.readDir === undefined
				? null
				: resolveScopedReadDir(turn.cwd, turn.readDir, turn.writeDir);
		if (turn.readDir !== undefined && !readPaths) {
			yield {
				kind: "error",
				message: SCOPED_READ_PATH_ERROR,
			};
			yield { kind: "turn_end" };
			return;
		}
		const resolvedCwd = scopedPaths?.cwd ?? turn.cwd;
		const resolvedWriteDir = scopedPaths?.writeDir ?? turn.cwd;
		const sandbox =
			turn.writeDir && !directoryWrite ? "workspace-write" : "read-only";
		const args = ["exec", "--json", "--skip-git-repo-check"];
		if (directoryWrite) {
			const filesystemPermissions = [
				`${tomlBasicString(resolvedCwd)}="read"`,
				...(readPaths ? [`${tomlBasicString(readPaths.readDir)}="read"`] : []),
				`${tomlBasicString(resolvedWriteDir)}="write"`,
			].join(",");
			args.push(
				"--ignore-user-config",
				"--strict-config",
				"-C",
				resolvedWriteDir,
			);
			args.push(
				"-c",
				'default_permissions="one_pager_write"',
				"-c",
				'permissions.one_pager_write.extends=":read-only"',
				"-c",
				`permissions.one_pager_write.filesystem={${filesystemPermissions}}`,
			);
		} else {
			args.push("-C", turn.cwd, "--sandbox", sandbox);
			args.push(
				"-c",
				`projects={${tomlBasicString(turn.cwd)}={trust_level="untrusted"}}`,
			);
		}
		// Without an explicit policy, Codex 0.174+ derives one that asks before
		// every command in an untrusted project, and exec rejects each request.
		// "never" runs commands inside the sandbox and refuses to leave it.
		args.push("-c", 'approval_policy="never"');
		if (this.model) args.push("-m", this.model);
		if (this.effort) {
			args.push("-c", `model_reasoning_effort=${this.effort}`);
		}
		args.push("-c", `developer_instructions=${tomlBasicString(systemPrompt)}`);
		if (turn.writeDir && !directoryWrite) args.push("--add-dir", turn.writeDir);
		if (readPaths && !directoryWrite) {
			args.push("--add-dir", readPaths.readDir);
		}
		if (turn.sessionId) {
			args.push("resume", turn.sessionId, "--", turn.message);
		} else {
			args.push("--", turn.message);
		}

		let lastSessionId: string | null = null;
		let sessionEmitted = false;
		let sawError = false;
		let turnEnded = false;
		let pendingError: string | null = null;
		const state = { textEmitted: false };

		if (turn.sessionId) {
			yield { kind: "session", sessionId: turn.sessionId };
			lastSessionId = turn.sessionId;
			sessionEmitted = true;
		}

		try {
			for await (const line of this.execFn(this.binary, args, {
				cwd: directoryWrite ? resolvedWriteDir : turn.cwd,
				signal: turn.signal,
			})) {
				if (turn.signal?.aborted) return;
				if (turnEnded) continue;

				const parsed = parseJson(line, "Codex");
				if (parsed.tag === "provider" && parsed.value.type === "error") {
					pendingError = nestedMessage(parsed.value.message ?? parsed.value, [
						"message",
						"error",
						"detail",
					]);
					continue;
				}
				const event =
					parsed.tag === "event"
						? parsed.event
						: mapCodexEvent(parsed.value, state);
				if (!event) continue;
				if (event.kind === "session") {
					if (event.sessionId === lastSessionId) continue;
					yield event;
					lastSessionId = event.sessionId;
					sessionEmitted = true;
					continue;
				}
				if (event.kind === "error") sawError = true;
				if (event.kind === "turn_end") turnEnded = true;
				yield event;
			}
		} catch (error) {
			if (turn.signal?.aborted) return;
			if (!sawError && !turnEnded) {
				sawError = true;
				yield {
					kind: "error",
					message: pendingError ?? errorMessage(error),
				};
			}
		}

		if (turn.signal?.aborted || turnEnded) return;
		if (!sawError && pendingError) {
			yield { kind: "error", message: pendingError };
			sawError = true;
		}
		if (!sessionEmitted && !sawError) {
			yield { kind: "error", message: "Codex did not emit a session id" };
		}
		yield { kind: "turn_end" };
	}
}
