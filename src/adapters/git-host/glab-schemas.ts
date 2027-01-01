import { z } from "zod";

const NonEmptyString = z.string().min(1);

export const GitLabAuthorSchema = z
	.object({
		username: NonEmptyString.optional(),
		name: NonEmptyString.optional(),
	})
	.passthrough()
	.refine((author) => Boolean(author.username ?? author.name), {
		message: "GitLab author must include username or name",
	});

export const GitLabDiffRefsSchema = z
	.object({
		base_sha: NonEmptyString,
		start_sha: NonEmptyString,
		head_sha: NonEmptyString,
	})
	.passthrough();
export const GitLabMergeRequestSchema = z
	.object({
		iid: z.number().int().positive(),
		title: NonEmptyString,
		description: z.string().nullable(),
		web_url: z.string().url(),
		author: GitLabAuthorSchema,
		source_branch: NonEmptyString,
		target_branch: NonEmptyString,
		sha: NonEmptyString.optional(),
		diff_refs: GitLabDiffRefsSchema,
		state: NonEmptyString,
	})
	.passthrough();
const GitLabApprovalIdentitySchema = z.union([
	z.string().min(1),
	GitLabAuthorSchema,
	z.object({ user: GitLabAuthorSchema }).passthrough(),
]);

export const GitLabApprovalRuleSchema = z
	.object({
		name: NonEmptyString,
		approvals_required: z.number().int().nonnegative(),
		approvals_left: z.number().int().nonnegative().optional(),
		approved_by: z.array(GitLabApprovalIdentitySchema),
	})
	.passthrough();

export const GitLabApprovalStateSchema = z
	.object({
		user_has_approved: z.boolean().optional().default(false),
		approvals_left: z.number().int().nonnegative().nullable().optional(),
		approved_by: z.array(GitLabApprovalIdentitySchema),
		rules: z.array(GitLabApprovalRuleSchema).optional(),
	})
	.passthrough();

const PositiveLine = z.number().int().positive().nullable();

const GitLabDiscussionLineRangeEntrySchema = z
	.object({
		type: z.enum(["new", "old"]).nullable().optional(),
		old_line: PositiveLine,
		new_line: PositiveLine,
	})
	.passthrough()
	.refine(
		(entry) => {
			if (entry.type === "new") {
				return entry.new_line !== null;
			}

			if (entry.type === "old") {
				return entry.old_line !== null;
			}

			return entry.old_line !== null || entry.new_line !== null;
		},
		{
			message: "GitLab line range entry must include its selected side line",
		},
	);

export const GitLabPositionSchema = z
	.object({
		old_path: z.string().nullable(),
		new_path: z.string().nullable(),
		old_line: z
			.number()
			.int()
			.nonnegative()
			.nullable()
			.optional()
			.default(null),
		new_line: z
			.number()
			.int()
			.nonnegative()
			.nullable()
			.optional()
			.default(null),
		line_range: z
			.object({
				start: GitLabDiscussionLineRangeEntrySchema,
				end: GitLabDiscussionLineRangeEntrySchema,
			})
			.passthrough()
			.nullable()
			.optional(),
	})
	.passthrough();

export const GitLabNoteSchema = z
	.object({
		id: z.union([NonEmptyString, z.number().int().nonnegative()]),
		author: GitLabAuthorSchema,
		body: z.string(),
		created_at: NonEmptyString,
		system: z.boolean(),
		resolved: z.boolean().nullable().optional().default(false),
		position: GitLabPositionSchema.nullable().optional().default(null),
	})
	.passthrough();

export const GitLabDiscussionSchema = z
	.object({
		id: z.union([NonEmptyString, z.number().int().nonnegative()]),
		notes: z.array(GitLabNoteSchema),
		resolved: z.boolean().nullable().optional(),
		individual_note: z.boolean().optional(),
	})
	.passthrough();

export const GitLabDiscussionPageSchema = z.array(GitLabDiscussionSchema);

export type GitLabMergeRequest = z.infer<typeof GitLabMergeRequestSchema>;
export type GitLabDiscussion = z.infer<typeof GitLabDiscussionSchema>;
