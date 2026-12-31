import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PortError } from "../../core/errors";
import {
	flushLogger,
	initializeLogger,
	MemoryLogSink,
	resetLogger,
} from "../../core/logger";
import type { AgentEvent, AgentTurn } from "../../ports/review-agent";
import { CodexAgentAdapter } from "./codex";
import type { AgentExec } from "./exec";

interface Call {
	binary: string;
	args: string[];
	cwd: string;
}

const baseTurn = {
	cwd: process.cwd(),
	message: "Review this change",
};

async function withPrompt<T>(
	text: string,
	fn: (systemPromptFile: string) => Promise<T>,
): Promise<T> {
	const dir = await mkdtemp(join(tmpdir(), "codex-test-"));
	const systemPromptFile = join(dir, "system-prompt.md");
	try {
		await writeFile(systemPromptFile, text);
		return await fn(systemPromptFile);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

function makeTurn(
	systemPromptFile: string,
	overrides: Partial<AgentTurn> = {},
): AgentTurn {
	return { ...baseTurn, systemPromptFile, ...overrides };
}

async function collect(
	source: AsyncIterable<AgentEvent>,
): Promise<AgentEvent[]> {
	const events: AgentEvent[] = [];
	for await (const event of source) events.push(event);
	return events;
}

async function fixtureLines(name = "codex-turn.ndjson"): Promise<string[]> {
	const text = await Bun.file(
		new URL(`../../../test/fixtures/agent/${name}`, import.meta.url),
	).text();
	return text.split(/\r?\n/).filter((line) => line.length > 0);
}

function replay(lines: string[], calls: Call[]): AgentExec {
	return async function* (binary, args, opts) {
		calls.push({ binary, args, cwd: opts.cwd });
		for (const line of lines) {
			if (opts.signal?.aborted) return;
			yield line;
		}
	};
}

function jsonLine(value: unknown): string {
	return JSON.stringify(value);
}
async function withScopedDirectories<T>(
	run: (paths: {
		readDir: string;
		resolvedReadDir: string;
		writeDir: string;
	}) => Promise<T>,
): Promise<T> {
	const root = await mkdtemp(join(tmpdir(), "codex-scoped-paths-"));
	const readDir = join(root, "evidence");
	const writeDir = join(root, "output");
	try {
		await mkdir(readDir);
		await mkdir(writeDir);
		return await run({
			readDir,
			resolvedReadDir: await realpath(readDir),
			writeDir,
		});
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}

describe("CodexAgentAdapter", () => {
	test("maps the committed fixture into ordered shared events", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter({
				exec: replay(await fixtureLines(), calls),
			});

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "session", sessionId: "fixture-codex-thread" },
				{ kind: "tool", name: "bash", phase: "start" },
				{ kind: "tool", name: "bash", phase: "end" },
				{ kind: "text", delta: "Hello from Codex" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("uses the exact read-only argv for a new session", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(replay([], calls));
			await collect(adapter.run(makeTurn(systemPromptFile)));

			expect(calls).toEqual([
				{
					binary: "codex",
					args: [
						"exec",
						"--json",
						"--skip-git-repo-check",
						"-C",
						baseTurn.cwd,
						"--sandbox",
						"read-only",
						"-c",
						`projects={"${baseTurn.cwd}"={trust_level="untrusted"}}`,
						"-c",
						'approval_policy="never"',
						"-c",
						'developer_instructions="System prompt"',
						"--",
						baseTurn.message,
					],
					cwd: baseTurn.cwd,
				},
			]);
		});
	});

	test("adds model and workspace-write options when configured", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const writeDir = join(tmpdir(), "codex-write-dir");
			const adapter = new CodexAgentAdapter({
				exec: replay([], calls),
				model: "gpt-5.2",
			});
			await collect(adapter.run(makeTurn(systemPromptFile, { writeDir })));

			expect(calls[0]?.args).toEqual([
				"exec",
				"--json",
				"--skip-git-repo-check",
				"-C",
				baseTurn.cwd,
				"--sandbox",
				"workspace-write",
				"-c",
				`projects={"${baseTurn.cwd}"={trust_level="untrusted"}}`,
				"-c",
				'approval_policy="never"',
				"-m",
				"gpt-5.2",
				"-c",
				'developer_instructions="System prompt"',
				"--add-dir",
				writeDir,
				"--",
				baseTurn.message,
			]);
		});
	});

	test("sets an approval policy that needs no answer on every kind of turn", async () => {
		await withScopedDirectories(async ({ writeDir }) => {
			await withPrompt("System prompt", async (systemPromptFile) => {
				const turns: Partial<AgentTurn>[] = [
					{},
					{ sessionId: "s-1" },
					{ writeDir },
					{ writeDir, writeScope: "directory" },
				];
				for (const overrides of turns) {
					const calls: Call[] = [];
					const adapter = new CodexAgentAdapter(replay([], calls));
					await collect(adapter.run(makeTurn(systemPromptFile, overrides)));

					const args = calls[0]?.args ?? [];
					const options = args.slice(
						0,
						args.indexOf(overrides.sessionId ? "resume" : "--"),
					);
					const config = options.filter((_, i) => options[i - 1] === "-c");
					expect(config).toContain('approval_policy="never"');
				}
			});
		});
	});

	test("enforces separate read-only evidence and directory-scoped write grants", async () => {
		await withScopedDirectories(
			async ({ readDir, resolvedReadDir, writeDir }) => {
				const calls: Call[] = [];
				await withPrompt("System prompt", async (systemPromptFile) => {
					const resolvedWriteDir = resolve(writeDir);
					const adapter = new CodexAgentAdapter(replay([], calls));
					await collect(
						adapter.run(
							makeTurn(systemPromptFile, {
								readDir,
								writeDir,
								writeScope: "directory",
							}),
						),
					);

					expect(adapter.supportsScopedWrites).toBe(true);
					const filesystemPermission =
						`permissions.one_pager_write.filesystem={${JSON.stringify(resolve(baseTurn.cwd))}="read",` +
						`${JSON.stringify(resolvedReadDir)}="read",` +
						`${JSON.stringify(resolvedWriteDir)}="write"}`;
					expect(calls[0]).toEqual({
						binary: "codex",
						args: [
							"exec",
							"--json",
							"--skip-git-repo-check",
							"--ignore-user-config",
							"--strict-config",
							"-C",
							resolvedWriteDir,
							"-c",
							'default_permissions="one_pager_write"',
							"-c",
							'permissions.one_pager_write.extends=":read-only"',
							"-c",
							filesystemPermission,
							"-c",
							'approval_policy="never"',
							"-c",
							'developer_instructions="System prompt"',
							"--",
							baseTurn.message,
						],
						cwd: resolvedWriteDir,
					});
				});
			},
		);
	});

	test("fails closed for invalid directory-scoped paths in both dimensions", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(replay([], calls));
			const invalidTurns = [
				{ cwd: baseTurn.cwd, writeDir: undefined },
				{ cwd: baseTurn.cwd, writeDir: "" },
				{ cwd: baseTurn.cwd, writeDir: `${baseTurn.cwd}/review-output ` },
				{ cwd: baseTurn.cwd, writeDir: `${baseTurn.cwd}/review-\0output` },
				{ cwd: baseTurn.cwd, writeDir: baseTurn.cwd },
				{ cwd: baseTurn.cwd, writeDir: join(baseTurn.cwd, "review-output") },
				{ cwd: baseTurn.cwd, writeDir: join(baseTurn.cwd, ".git") },
				{ cwd: baseTurn.cwd, writeDir: join(baseTurn.cwd, ".git", "config") },
				{ cwd: baseTurn.cwd, writeDir: join(baseTurn.cwd, "..") },
				{
					cwd: "",
					writeDir: `${baseTurn.cwd}/review-output`,
				},
				{
					cwd: "relative-cwd",
					writeDir: `${baseTurn.cwd}/review-output`,
				},
				{
					cwd: `${baseTurn.cwd} `,
					writeDir: `${baseTurn.cwd}/review-output`,
				},
				{
					cwd: `${baseTurn.cwd}\0`,
					writeDir: `${baseTurn.cwd}/review-output`,
				},
			];
			for (const paths of invalidTurns) {
				expect(
					await collect(
						adapter.run(
							makeTurn(systemPromptFile, {
								...paths,
								writeScope: "directory",
							}),
						),
					),
				).toEqual([
					{
						kind: "error",
						message:
							"Directory-scoped writes require an absolute writeDir outside the worktree and not its parent",
					},
					{ kind: "turn_end" },
				]);
			}
			await withScopedDirectories(async ({ writeDir }) => {
				for (const readDir of [
					"",
					"relative-evidence",
					baseTurn.cwd,
					join(baseTurn.cwd, "review-evidence"),
					join(baseTurn.cwd, ".."),
					writeDir,
				]) {
					expect(
						await collect(
							adapter.run(
								makeTurn(systemPromptFile, {
									readDir,
									writeDir,
									writeScope: "directory",
								}),
							),
						),
					).toEqual([
						{
							kind: "error",
							message:
								"Read-only directory grants require an absolute readDir outside the worktree and separate from writeDir",
						},
						{ kind: "turn_end" },
					]);
				}
			});
			expect(calls).toEqual([]);
		});
	});

	test("passes model-supported reasoning effort as a Codex config pair", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter({
				exec: replay([], calls),
				model: "gpt-6-sol",
				effort: "ultra",
			});
			await collect(adapter.run(makeTurn(systemPromptFile)));

			const args = calls[0]?.args ?? [];
			const effortIndex = args.indexOf("model_reasoning_effort=ultra");
			expect(args.slice(effortIndex - 1, effortIndex + 1)).toEqual([
				"-c",
				"model_reasoning_effort=ultra",
			]);
		});
	});

	test("rejects unsupported model-specific Codex effort", () => {
		expect(
			() =>
				new CodexAgentAdapter({
					model: "gpt-6-luna",
					effort: "ultra",
				}),
		).toThrow("codex effort must be one of: low, medium, high, xhigh, max");
		expect(
			() =>
				new CodexAgentAdapter({
					model: "unknown-model",
					effort: "high",
				}),
		).toThrow("codex effort must be one of: ");
	});
	test("TOML-escapes project paths in the untrusted override", async () => {
		const calls: Call[] = [];
		const cwd = '/tmp/review "project"\\folder';
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(replay([], calls));
			await collect(adapter.run(makeTurn(systemPromptFile, { cwd })));

			const configIndex = calls[0]?.args.indexOf("-c") ?? -1;
			expect(calls[0]?.args[configIndex + 1]).toBe(
				'projects={"/tmp/review \\"project\\"\\\\folder"={trust_level="untrusted"}}',
			);
		});
	});

	test("resumes the requested session and emits its id before stream events", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(
				replay(
					[
						jsonLine({ type: "thread.started", thread_id: "s-1" }),
						jsonLine({ type: "turn.completed" }),
					],
					calls,
				),
			);
			const events = await collect(
				adapter.run(makeTurn(systemPromptFile, { sessionId: "s-1" })),
			);

			expect(calls[0]?.args.slice(-4)).toEqual([
				"resume",
				"s-1",
				"--",
				baseTurn.message,
			]);
			expect(events[0]).toEqual({ kind: "session", sessionId: "s-1" });
			expect(events).toEqual([
				{ kind: "session", sessionId: "s-1" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("encodes developer instructions as a well-formed TOML basic string", async () => {
		const calls: Call[] = [];
		const prompt = 'a"b\\c\nd\te\u0001f\u007Fg\uD800h';
		const expected =
			String.raw`developer_instructions="a\"b\\c\nd\te\u0001f\u007Fg` +
			'\uFFFDh"';
		await withPrompt(prompt, async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(replay([], calls));
			await collect(adapter.run(makeTurn(systemPromptFile)));

			const configIndex = calls[0]?.args.lastIndexOf("-c") ?? -1;
			expect(calls[0]?.args[configIndex + 1]).toBe(expected);
		});
	});

	test("drops a duplicate resumed thread id and preserves turn completion", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(
				replay(
					[
						jsonLine({ type: "thread.started", thread_id: "s-1" }),
						jsonLine({ type: "turn.completed" }),
					],
					calls,
				),
			);

			expect(
				await collect(
					adapter.run(makeTurn(systemPromptFile, { sessionId: "s-1" })),
				),
			).toEqual([{ kind: "session", sessionId: "s-1" }, { kind: "turn_end" }]);
		});
	});

	test("emits a changed thread id after the resumed id", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(
				replay(
					[
						jsonLine({ type: "thread.started", thread_id: "s-2" }),
						jsonLine({ type: "turn.completed" }),
					],
					calls,
				),
			);

			expect(
				await collect(
					adapter.run(makeTurn(systemPromptFile, { sessionId: "s-1" })),
				),
			).toEqual([
				{ kind: "session", sessionId: "s-1" },
				{ kind: "session", sessionId: "s-2" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("separates consecutive assistant messages with a blank line", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(
				replay(
					[
						jsonLine({ type: "thread.started", thread_id: "s-1" }),
						jsonLine({
							type: "item.completed",
							item: { type: "agent_message", text: "A" },
						}),
						jsonLine({
							type: "item.completed",
							item: { type: "agent_message", text: "B" },
						}),
					],
					calls,
				),
			);

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "session", sessionId: "s-1" },
				{ kind: "text", delta: "A" },
				{ kind: "text", delta: "\n\nB" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("names MCP tool events from item.tool", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(
				replay(
					[
						jsonLine({ type: "thread.started", thread_id: "s-1" }),
						jsonLine({
							type: "item.started",
							item: { type: "mcp_tool_call", tool: "search" },
						}),
						jsonLine({
							type: "item.completed",
							item: { type: "mcp_tool_call", tool: "search" },
						}),
					],
					calls,
				),
			);

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "session", sessionId: "s-1" },
				{ kind: "tool", name: "search", phase: "start" },
				{ kind: "tool", name: "search", phase: "end" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("maps a completed file change to apply_patch end", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(
				replay(
					[
						jsonLine({ type: "thread.started", thread_id: "s-1" }),
						jsonLine({
							type: "item.completed",
							item: { type: "file_change" },
						}),
					],
					calls,
				),
			);

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "session", sessionId: "s-1" },
				{ kind: "tool", name: "apply_patch", phase: "end" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("shows tool calls and skips internal items that newer Codex versions send", async () => {
		await withPrompt("System prompt", async (systemPromptFile) => {
			const item = (phase: "started" | "completed", value: object) =>
				jsonLine({ type: `item.${phase}`, item: value });
			const exec = { type: "tool_call", tool: "exec" };
			const command = { type: "command_execution", command: "cat notes.txt" };
			const adapter = new CodexAgentAdapter(
				replay(
					[
						jsonLine({ type: "thread.started", thread_id: "s-1" }),
						item("completed", { type: "hook_prompt" }),
						item("started", exec),
						item("started", command),
						item("completed", command),
						item("completed", exec),
						item("started", { type: "tool_call", tool: "view_image" }),
						item("completed", { type: "tool_call", tool: "view_image" }),
						item("completed", { type: "function_call_output", name: "notes" }),
						item("started", { type: "sub_agent_activity", kind: "completed" }),
						item("completed", {
							type: "sub_agent_activity",
							kind: "completed",
						}),
						item("completed", {
							type: "agent_message",
							text: "Done",
							phase: "final_answer",
						}),
						jsonLine({ type: "turn.completed", usage: {} }),
					],
					[],
				),
			);

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "session", sessionId: "s-1" },
				{ kind: "tool", name: "bash", phase: "start" },
				{ kind: "tool", name: "bash", phase: "end" },
				{ kind: "tool", name: "view_image", phase: "start" },
				{ kind: "tool", name: "view_image", phase: "end" },
				{ kind: "text", delta: "Done" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("logs the type of each unknown event without its content", async () => {
		const sink = new MemoryLogSink();
		await initializeLogger({ sink });
		try {
			await withPrompt("System prompt", async (systemPromptFile) => {
				const adapter = new CodexAgentAdapter(
					replay(
						[
							jsonLine({ type: "thread.started", thread_id: "s-1" }),
							jsonLine({
								type: "item.started",
								item: { type: "future_item", text: "invented content" },
							}),
							jsonLine({ type: "future.event", text: "invented content" }),
							jsonLine({ type: "turn.completed", usage: {} }),
						],
						[],
					),
				);
				await collect(adapter.run(makeTurn(systemPromptFile)));
			});
			await flushLogger();

			expect(
				sink.events.map(({ level, event, data }) => ({ level, event, data })),
			).toEqual([
				{
					level: "warn",
					event: "review-agent.unknown-event",
					data: { provider: "Codex", eventType: "future_item" },
				},
				{
					level: "warn",
					event: "review-agent.unknown-event",
					data: { provider: "Codex", eventType: "future.event" },
				},
			]);
		} finally {
			resetLogger();
		}
	});

	test("diagnoses an unknown completed item type", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(
				replay(
					[
						jsonLine({ type: "thread.started", thread_id: "s-1" }),
						jsonLine({
							type: "item.completed",
							item: { type: "future_item" },
						}),
					],
					calls,
				),
			);

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "session", sessionId: "s-1" },
				{
					kind: "diagnostic",
					code: "unknown_event",
					message: "Unknown agent event type: future_item",
					eventType: "future_item",
					raw: {
						type: "item.completed",
						item: { type: "future_item" },
					},
				},
				{ kind: "turn_end" },
			]);
		});
	});

	test("preflight executes codex --version", async () => {
		const calls: Call[] = [];
		const adapter = new CodexAgentAdapter(replay([], calls));
		await adapter.preflight();

		expect(calls).toEqual([
			{ binary: "codex", args: ["--version"], cwd: process.cwd() },
		]);
	});

	test("maps turn.failed to an error followed by turn_end", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(
				replay(
					[
						jsonLine({
							type: "turn.failed",
							error: { message: "turn failed" },
						}),
					],
					calls,
				),
			);

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "error", message: "turn failed" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("suppresses a non-terminal top-level error when the turn completes", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(
				replay(
					[
						jsonLine({ type: "thread.started", thread_id: "s-1" }),
						jsonLine({ type: "error", message: "pending warning" }),
						jsonLine({ type: "turn.completed" }),
					],
					calls,
				),
			);

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "session", sessionId: "s-1" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("emits a pending top-level error when the stream ends", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(
				replay(
					[jsonLine({ type: "error", message: "pending failure" })],
					calls,
				),
			);

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "error", message: "pending failure" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("uses a pending top-level error when the executor throws", async () => {
		await withPrompt("System prompt", async (systemPromptFile) => {
			const exec: AgentExec = async function* () {
				yield jsonLine({ type: "error", message: "pending failure" });
				throw new Error("executor failed");
			};
			const adapter = new CodexAgentAdapter(exec);

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "error", message: "pending failure" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("reports an executor error while resuming an existing thread", async () => {
		await withPrompt("System prompt", async (systemPromptFile) => {
			const exec: AgentExec = () => {
				throw new PortError("thread not found");
			};
			const adapter = new CodexAgentAdapter(exec);

			expect(
				await collect(
					adapter.run(makeTurn(systemPromptFile, { sessionId: "s-1" })),
				),
			).toEqual([
				{ kind: "session", sessionId: "s-1" },
				{ kind: "error", message: "thread not found" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("reports a missing session id when a successful stream omits it", async () => {
		const calls: Call[] = [];
		await withPrompt("System prompt", async (systemPromptFile) => {
			const adapter = new CodexAgentAdapter(replay([], calls));

			expect(await collect(adapter.run(makeTurn(systemPromptFile)))).toEqual([
				{ kind: "error", message: "Codex did not emit a session id" },
				{ kind: "turn_end" },
			]);
		});
	});

	test("stops yielding after aborting mid-stream", async () => {
		await withPrompt("System prompt", async (systemPromptFile) => {
			const exec: AgentExec = async function* () {
				yield jsonLine({ type: "thread.started", thread_id: "s-1" });
				yield jsonLine({
					type: "item.completed",
					item: { type: "agent_message", text: "must not be emitted" },
				});
			};
			const adapter = new CodexAgentAdapter(exec);
			const controller = new AbortController();
			const iterator = adapter
				.run(makeTurn(systemPromptFile, { signal: controller.signal }))
				[Symbol.asyncIterator]();

			expect(await iterator.next()).toEqual({
				done: false,
				value: { kind: "session", sessionId: "s-1" },
			});
			controller.abort();
			expect(await iterator.next()).toEqual({ done: true, value: undefined });
		});
	});

	test("reports an unreadable system prompt without executing Codex", async () => {
		const dir = await mkdtemp(join(tmpdir(), "codex-test-"));
		const calls: Call[] = [];
		try {
			const adapter = new CodexAgentAdapter(replay([], calls));
			const events = await collect(
				adapter.run(makeTurn(join(dir, "missing-system-prompt.md"))),
			);

			expect(events[0]?.kind).toBe("error");
			expect(events.slice(1)).toEqual([{ kind: "turn_end" }]);
			expect(calls).toEqual([]);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
