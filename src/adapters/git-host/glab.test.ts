import { describe, expect, test } from "bun:test";
import { PortError } from "../../core/errors";
import type { CreateDiscussionInput } from "../../ports/git-host";
import { parseFileDiff } from "../../shared/diff-parse";
import type { MrRef } from "../../shared/mr-url";
import { buildPosition } from "./gitlab-position";
import { GlabAdapter, type GlabExec, type GlabExecResult } from "./glab";

function ok(stdout: string): GlabExecResult {
	return { stdout, stderr: "", exitCode: 0 };
}

function fail(stderr: string, exitCode = 1): GlabExecResult {
	return { stdout: "", stderr, exitCode };
}

describe("GlabAdapter", () => {
	let calls: string[][];

	function makeGlab(script: Record<string, GlabExecResult>) {
		calls = [];
		const exec: GlabExec = async (args: string[]) => {
			calls.push(args);
			const key = args.join(" ");
			const result = script[key];
			if (!result) throw new Error(`unscripted glab call: ${key}`);
			return result;
		};
		return new GlabAdapter(exec);
	}

	describe("getGitLabAuthToken", () => {
		test("requests and extracts a host-scoped token from glab auth status", async () => {
			const glab = makeGlab({
				"auth status --hostname gitlab.example.com --show-token": ok(
					"✓ Logged in to gitlab.example.com as reviewer\n✓ Token found: private-token\n",
				),
			});

			await expect(glab.getGitLabAuthToken("gitlab.example.com")).resolves.toBe(
				"private-token",
			);
			expect(calls).toEqual([
				["auth", "status", "--hostname", "gitlab.example.com", "--show-token"],
			]);
		});

		test("extracts the token from glab auth status stderr", async () => {
			const glab = makeGlab({
				"auth status --hostname gitlab.example.com --show-token": {
					stdout: "Logged in to gitlab.example.com as reviewer\n",
					stderr: "✓ Token found: private-token\n",
					exitCode: 0,
				},
			});

			await expect(glab.getGitLabAuthToken("gitlab.example.com")).resolves.toBe(
				"private-token",
			);
		});

		test("returns no token when glab cannot authenticate the host", async () => {
			const glab = makeGlab({
				"auth status --hostname gitlab.example.com --show-token":
					fail("not authenticated"),
			});

			await expect(glab.getGitLabAuthToken("gitlab.example.com")).resolves.toBe(
				null,
			);
		});

		test("returns no token when authenticated output omits it", async () => {
			const glab = makeGlab({
				"auth status --hostname gitlab.example.com --show-token": ok(
					"Logged in to gitlab.example.com",
				),
			});

			await expect(glab.getGitLabAuthToken("gitlab.example.com")).resolves.toBe(
				null,
			);
		});
	});

	test("a failed command keeps the message and the exit code of glab", async () => {
		const glab = makeGlab({
			"api --hostname gitlab.example.com projects/group%2Fapi/merge_requests/42":
				fail("forbidden", 17),
		});

		await expect(
			glab.fetchMr({
				host: "gitlab.example.com",
				projectPath: "group/api",
				iid: 42,
			}),
		).rejects.toMatchObject({
			message: "forbidden",
			stderr: "forbidden",
			code: 17,
		});
	});

	describe("listDiscussions", () => {
		test("preserves GitLab individual_note marker", async () => {
			const ref: MrRef = {
				host: "gitlab.example.com",
				projectPath: "group/sub/project",
				iid: 42,
			};
			const glab = makeGlab({
				"api --hostname gitlab.example.com --paginate projects/group%2Fsub%2Fproject/merge_requests/42/discussions":
					ok(
						JSON.stringify([
							{
								id: "global-note",
								individual_note: true,
								resolved: null,
								notes: [
									{
										id: 1,
										author: { username: "reviewer" },
										body: "global comment",
										created_at: "2026-08-30T00:00:00Z",
										system: false,
									},
								],
							},
						]),
					),
			});

			await expect(glab.listDiscussions(ref)).resolves.toMatchObject([
				{ id: "global-note", individualNote: true, resolved: false },
			]);
		});
		test("includes the failing field path for invalid discussion data", async () => {
			const ref: MrRef = {
				host: "gitlab.example.com",
				projectPath: "group/sub/project",
				iid: 42,
			};
			const glab = makeGlab({
				"api --hostname gitlab.example.com --paginate projects/group%2Fsub%2Fproject/merge_requests/42/discussions":
					ok(JSON.stringify([{ id: null, notes: [] }])),
			});

			await expect(glab.listDiscussions(ref)).rejects.toThrow(
				"Invalid GitLab discussion response: 0.id: Invalid input",
			);
		});
	});
	describe("incoming discussion positions", () => {
		const ref: MrRef = {
			host: "gitlab.example.com",
			projectPath: "group/sub/project",
			iid: 42,
		};

		function discussion(position: unknown) {
			return JSON.stringify([
				{
					id: "positioned",
					notes: [
						{
							id: 1,
							author: { username: "reviewer" },
							body: "note",
							created_at: "2026-08-30T00:00:00Z",
							system: false,
							position,
						},
					],
				},
			]);
		}

		test("uses range endpoint side and retains scalar-only position mapping", async () => {
			const range = {
				start: {
					line_code: "start",
					type: "old",
					old_line: 4,
					new_line: null,
				},
				end: {
					line_code: "end",
					type: "new",
					old_line: null,
					new_line: 7,
				},
			};
			const positions = [
				{
					old_path: "src/old.ts",
					new_path: "src/renamed.ts",
					old_line: 150,
					new_line: 150,
					line_range: range,
					expected: {
						newPath: "src/renamed.ts",
						oldPath: "src/old.ts",
						newLine: 7,
						oldLine: null,
					},
				},
				{
					old_path: "src/old.ts",
					new_path: "src/new.ts",
					old_line: 6,
					new_line: 8,
					line_range: {
						...range,
						end: {
							line_code: "end",
							type: "old",
							old_line: 6,
							new_line: 8,
						},
					},
					expected: {
						newPath: "src/new.ts",
						oldPath: "src/old.ts",
						newLine: null,
						oldLine: 6,
					},
				},
				{
					old_path: "src/old.ts",
					new_path: "src/new.ts",
					old_line: null,
					new_line: 8,
					expected: {
						newPath: "src/new.ts",
						oldPath: "src/old.ts",
						newLine: 8,
						oldLine: null,
					},
				},
				{
					old_path: "src/old.ts",
					new_path: "src/new.ts",
					new_line: 8,
					expected: {
						newPath: "src/new.ts",
						oldPath: "src/old.ts",
						newLine: 8,
						oldLine: null,
					},
				},
				{
					old_path: "src/old.ts",
					new_path: "src/new.ts",
					old_line: 6,
					new_line: null,
					expected: {
						newPath: "src/new.ts",
						oldPath: "src/old.ts",
						newLine: null,
						oldLine: 6,
					},
				},
				{
					old_path: "src/old.ts",
					new_path: "src/new.ts",
					old_line: null,
					new_line: 8,
					line_range: null,
					expected: {
						newPath: "src/new.ts",
						oldPath: "src/old.ts",
						newLine: 8,
						oldLine: null,
					},
				},
				{
					old_path: "src/old.ts",
					new_path: "src/new.ts",
					old_line: 6,
					new_line: null,
					line_range: null,
					expected: {
						newPath: "src/new.ts",
						oldPath: "src/old.ts",
						newLine: null,
						oldLine: 6,
					},
				},
			];

			for (const position of positions) {
				const glab = makeGlab({
					"api --hostname gitlab.example.com --paginate projects/group%2Fsub%2Fproject/merge_requests/42/discussions":
						ok(discussion(position)),
				});

				await expect(glab.listDiscussions(ref)).resolves.toMatchObject([
					{ position: position.expected },
				]);
			}

			const nullPosition = makeGlab({
				"api --hostname gitlab.example.com --paginate projects/group%2Fsub%2Fproject/merge_requests/42/discussions":
					ok(discussion(null)),
			});
			await expect(nullPosition.listDiscussions(ref)).resolves.toMatchObject([
				{ position: null },
			]);
		});
		test("accepts GitLab-returned ranges without line codes (issue #190)", async () => {
			const glab = makeGlab({
				"api --hostname gitlab.example.com --paginate projects/group%2Fsub%2Fproject/merge_requests/42/discussions":
					ok(
						discussion({
							base_sha: "87fe0f08eb6f68cccb89d05af7be294d77526e83",
							start_sha: "87fe0f08eb6f68cccb89d05af7be294d77526e83",
							head_sha: "aa48e9dd8394f0cf1b4db98e7d1bfcd98b1ec90e",
							old_path: "src/infrastructure/a2a/a2a-events.ts",
							new_path: "src/infrastructure/a2a/a2a-events.ts",
							position_type: "text",
							old_line: null,
							new_line: 129,
							line_range: {
								start: { old_line: null, new_line: 126, type: "new" },
								end: { old_line: null, new_line: 129, type: "new" },
							},
						}),
					),
			});

			const discussions = await glab.listDiscussions(ref);
			expect(discussions).toMatchObject([
				{
					position: {
						newPath: "src/infrastructure/a2a/a2a-events.ts",
						oldPath: "src/infrastructure/a2a/a2a-events.ts",
						newLine: 129,
						oldLine: null,
					},
				},
			]);
		});

		test("accepts returned ranges with an omitted start type", async () => {
			const glab = makeGlab({
				"api --hostname gitlab.example.com --paginate projects/group%2Fsub%2Fproject/merge_requests/42/discussions":
					ok(
						discussion({
							old_path: "src/old.ts",
							new_path: "src/new.ts",
							old_line: null,
							new_line: 129,
							line_range: {
								start: { old_line: null, new_line: 126 },
								end: { old_line: null, new_line: 129, type: "new" },
							},
						}),
					),
			});

			await expect(glab.listDiscussions(ref)).resolves.toMatchObject([
				{
					position: {
						newPath: "src/new.ts",
						oldPath: "src/old.ts",
						newLine: 129,
						oldLine: null,
					},
				},
			]);
		});

		test("rejects malformed present ranges rather than using scalar lines", async () => {
			const malformed = [
				{ start: {}, end: {} },
				{
					start: {
						line_code: "start",
						type: "new",
						old_line: null,
						new_line: 2,
					},
					end: {
						line_code: "end",
						type: "new",
						old_line: null,
						new_line: null,
					},
				},
				{
					start: {
						line_code: "start",
						type: "new",
						old_line: null,
						new_line: 2,
					},
				},
			];

			for (const line_range of malformed) {
				const glab = makeGlab({
					"api --hostname gitlab.example.com --paginate projects/group%2Fsub%2Fproject/merge_requests/42/discussions":
						ok(
							discussion({
								old_path: "src/old.ts",
								new_path: "src/new.ts",
								old_line: null,
								new_line: 150,
								line_range,
							}),
						),
				});
				await expect(glab.listDiscussions(ref)).rejects.toThrow(
					"Invalid GitLab discussion response",
				);
			}
		});
	});

	describe("createDiscussion", () => {
		const ref: MrRef = {
			host: "gitlab.example.com",
			projectPath: "group/sub/project",
			iid: 42,
		};

		const parsedDiff = parseFileDiff({
			path: "src/app.ts",
			statOnly: false,
			patch: [
				"diff --git a/src/app.ts b/src/app.ts",
				"--- a/src/app.ts",
				"+++ b/src/app.ts",
				"@@ -1,1 +1,2 @@",
				"-old",
				"+new",
				"+added",
			].join("\n"),
			insertions: 2,
			deletions: 1,
		});
		const refs = {
			baseSha: "base-sha",
			startSha: "start-sha",
			headSha: "head-sha",
		};
		test("posts one-line positions and accepts explicit-null response ranges", async () => {
			for (const selection of [
				{
					path: "src/app.ts",
					side: "new" as const,
					startLine: 2,
					endLine: 2,
					expected: { newLine: 2, oldLine: null },
				},
				{
					path: "src/app.ts",
					side: "old" as const,
					startLine: 1,
					endLine: 1,
					expected: { newLine: null, oldLine: 1 },
				},
			]) {
				const position = buildPosition(selection, parsedDiff, refs);
				const calls: { args: string[]; input?: string }[] = [];
				const response = JSON.stringify({
					id: "single-line-discussion",
					resolved: false,
					notes: [
						{
							id: 1,
							author: { username: "alice" },
							body: "Review this",
							created_at: "2026-08-16T00:00:00Z",
							system: false,
							position: { ...position, line_range: null },
						},
					],
				});
				const exec: GlabExec = async (args, input) => {
					calls.push({ args, input });
					return ok(response);
				};

				const discussion = await new GlabAdapter(exec).createDiscussion({
					ref,
					body: "Review this",
					selection,
					parsedDiff,
					diffRefs: refs,
				});

				expect(discussion.id).toBe("single-line-discussion");
				expect(discussion.position).toEqual({
					newPath: "src/app.ts",
					oldPath: "src/app.ts",
					...selection.expected,
				});
				expect(calls).toHaveLength(1);
				const request = JSON.parse(calls[0]?.input ?? "") as {
					body: string;
					position: Record<string, unknown>;
				};
				expect(request.body).toBe("Review this");
				expect(request.position).toEqual(position);
				expect(request.position).not.toHaveProperty("line_range");
				expect(calls[0]?.input).toBe(
					JSON.stringify({ body: "Review this", position }),
				);
			}
		});

		test("posts body and validated position as JSON stdin", async () => {
			const selection = {
				path: "src/app.ts",
				side: "new" as const,
				startLine: 1,
				endLine: 2,
			};
			const position = buildPosition(selection, parsedDiff, refs);
			const responsePosition = {
				...position,
				new_line: 150,
				line_range: {
					start: {
						line_code: "start",
						type: "new" as const,
						old_line: null,
						new_line: 122,
					},
					end: {
						line_code: "end",
						type: "new" as const,
						old_line: null,
						new_line: 127,
					},
				},
			};
			const response = JSON.stringify({
				id: "discussion-1",
				resolved: false,
				notes: [
					{
						id: 1,
						author: { username: "alice" },
						body: "Review this",
						created_at: "2026-08-16T00:00:00Z",
						system: false,
						position: responsePosition,
					},
				],
			});
			const calls: { args: string[]; input?: string }[] = [];
			const exec: GlabExec = async (args, input) => {
				calls.push({ args, input });
				return ok(response);
			};

			const discussion = await new GlabAdapter(exec).createDiscussion({
				ref,
				body: "Review this",
				selection,
				parsedDiff,
				diffRefs: refs,
			});

			expect(discussion.id).toBe("discussion-1");
			expect(discussion.position).toEqual({
				newPath: "src/app.ts",
				oldPath: "src/app.ts",
				newLine: 127,
				oldLine: null,
			});
			expect(calls).toHaveLength(1);
			expect(calls[0]?.args).toEqual([
				"api",
				"--hostname",
				"gitlab.example.com",
				"--method",
				"POST",
				"--header",
				"Content-Type: application/json",
				"--input",
				"-",
				"projects/group%2Fsub%2Fproject/merge_requests/42/discussions",
			]);
			expect(calls[0]?.input).toBe(
				JSON.stringify({ body: "Review this", position }),
			);
		});

		test("posts unpositioned discussion body as JSON stdin", async () => {
			const calls: { args: string[]; input?: string }[] = [];
			const exec: GlabExec = async (args, input) => {
				calls.push({ args, input });
				return ok(
					JSON.stringify({
						id: "discussion-2",
						resolved: false,
						notes: [],
					}),
				);
			};

			await new GlabAdapter(exec).createDiscussion({
				ref,
				body: "General review note",
			});

			expect(calls).toHaveLength(1);
			expect(JSON.parse(calls[0]?.input ?? "")).toEqual({
				body: "General review note",
			});
		});

		test("rejects invalid selections before host write", async () => {
			const calls: { args: string[]; input?: string }[] = [];
			const exec: GlabExec = async (args, input) => {
				calls.push({ args, input });
				return ok("unreachable");
			};

			await expect(
				new GlabAdapter(exec).createDiscussion({
					ref,
					body: "Review this",
					selection: {
						path: "src/app.ts",
						side: "new",
						startLine: 3,
						endLine: 3,
					},
					parsedDiff,
					diffRefs: refs,
				}),
			).rejects.toBeInstanceOf(PortError);
			expect(calls).toEqual([]);
		});

		test("rejects positioned selection without parsed diff before host write", async () => {
			const calls: { args: string[]; input?: string }[] = [];
			const exec: GlabExec = async (args, input) => {
				calls.push({ args, input });
				return ok("unreachable");
			};
			const invalid = {
				ref,
				body: "Review this",
				selection: {
					path: "src/app.ts",
					side: "new" as const,
					startLine: 1,
					endLine: 1,
				},
				diffRefs: refs,
			} as unknown as CreateDiscussionInput;

			await expect(
				new GlabAdapter(exec).createDiscussion(invalid),
			).rejects.toThrow("require parsedDiff and diffRefs");
			expect(calls).toEqual([]);
		});
	});

	describe("approval", () => {
		const ref: MrRef = {
			host: "gitlab.example.com",
			projectPath: "group/sub/project",
			iid: 42,
		};
		const approvalPath =
			"projects/group%2Fsub%2Fproject/merge_requests/42/approvals";
		const approvalPayload = {
			user_has_approved: false,
			approvals_left: 1,
			approved_by: [{ user: { username: "alice", name: "Alice" } }],
			rules: [
				{
					name: "Maintainers",
					approvals_required: 2,
					approvals_left: 1,
					approved_by: [{ user: { name: "Alice" } }],
				},
			],
		};

		test("fetches and normalizes approval state", async () => {
			const glab = makeGlab({
				[`api --hostname ${ref.host} ${approvalPath}`]: ok(
					JSON.stringify(approvalPayload),
				),
				"api /user": ok(
					JSON.stringify({ id: 1, username: "alice", name: "Alice" }),
				),
			});

			await expect(glab.fetchApprovalState(ref)).resolves.toEqual({
				approved: true,
				currentUser: "alice",
				approvedBy: ["alice"],
			});
		});

		test.each([
			["the /user request fails", fail("forbidden"), null],
			["/user is not JSON", ok("<html>"), null],
			["/user has only a name", ok(JSON.stringify({ name: "Alice" })), "Alice"],
		])("reads the signed-in user when %s", async (_case, user, currentUser) => {
			const glab = makeGlab({
				[`api --hostname ${ref.host} ${approvalPath}`]: ok(
					JSON.stringify(approvalPayload),
				),
				"api /user": user,
			});

			await expect(glab.fetchApprovalState(ref)).resolves.toMatchObject({
				approved: currentUser !== null,
				currentUser,
			});
		});

		test("posts current MR head SHA before refetching after approve", async () => {
			const mrPath = "projects/group%2Fsub%2Fproject/merge_requests/42";
			const mrPayload = {
				iid: 42,
				title: "Review",
				description: null,
				web_url:
					"https://gitlab.example.com/group/sub/project/-/merge_requests/42",
				author: { username: "bob" },
				source_branch: "feature",
				target_branch: "main",
				sha: "head-sha",
				diff_refs: {
					base_sha: "base-sha",
					start_sha: "start-sha",
					head_sha: "head-sha",
				},
				state: "opened",
			};
			const glab = makeGlab({
				[`api --hostname ${ref.host} ${mrPath}`]: ok(JSON.stringify(mrPayload)),
				[`api --hostname ${ref.host} --method POST --field sha=head-sha projects/group%2Fsub%2Fproject/merge_requests/42/approve`]:
					ok("{}"),
				[`api --hostname ${ref.host} ${approvalPath}`]: ok(
					JSON.stringify({
						...approvalPayload,
						user_has_approved: true,
						approvals_left: 0,
					}),
				),
				"api /user": ok(
					JSON.stringify({ id: 1, username: "alice", name: "Alice" }),
				),
			});

			await expect(glab.approveMr(ref)).resolves.toMatchObject({
				approved: true,
			});
			expect(calls).toEqual([
				["api", "--hostname", ref.host, mrPath],
				[
					"api",
					"--hostname",
					ref.host,
					"--method",
					"POST",
					"--field",
					"sha=head-sha",
					"projects/group%2Fsub%2Fproject/merge_requests/42/approve",
				],
				["api", "--hostname", ref.host, approvalPath],
				["api", "/user"],
			]);
		});

		test("posts unapprove then refetches approval state", async () => {
			const glab = makeGlab({
				[`api --hostname ${ref.host} --method POST projects/group%2Fsub%2Fproject/merge_requests/42/unapprove`]:
					ok("{}"),
				[`api --hostname ${ref.host} ${approvalPath}`]: ok(
					JSON.stringify({
						...approvalPayload,
						approved_by: [],
						approvals_left: 2,
					}),
				),
				"api /user": ok(
					JSON.stringify({ id: 1, username: "alice", name: "Alice" }),
				),
			});

			await expect(glab.unapproveMr(ref)).resolves.toMatchObject({
				approved: false,
				approvedBy: [],
			});
		});

		test("rejects malformed approval payload", async () => {
			const glab = makeGlab({
				[`api --hostname ${ref.host} ${approvalPath}`]: ok("{}"),
			});
			await expect(glab.fetchApprovalState(ref)).rejects.toThrow(
				"Invalid GitLab approval response",
			);
		});
	});
});
