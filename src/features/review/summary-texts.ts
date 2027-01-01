import { z } from "zod";

/**
 * The texts above the diff of a file or a step: Title, Why, Before and after, and
 * Not obvious. The browser uses this file too, so it has no server code.
 */

function singleLine(value: unknown): string {
	return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** Reader-facing text is optional: an unusable value is dropped, never a reason to reject the rest. */
const SummaryTextSchema = z
	.string()
	.transform(singleLine)
	.pipe(z.string().min(1))
	.optional()
	.catch(undefined);

/** Like the text, but an unusable bullet is dropped alone. No usable bullet means no list. */
function bulletsSchema<Bullet>(
	maximum: number,
	parse: (value: unknown) => Bullet | null,
) {
	return z
		.array(z.unknown())
		.transform((values) => {
			const bullets = values
				.map(parse)
				.filter((bullet) => bullet !== null)
				.slice(0, maximum);
			return bullets.length > 0 ? bullets : undefined;
		})
		.optional()
		.catch(undefined);
}

export interface Difference {
	/** Absent when nothing took this place before, as in a new file. */
	before?: string;
	after: string;
}

function parseDifference(value: unknown): Difference | null {
	if (typeof value !== "object" || value === null) return null;
	const before = singleLine("before" in value ? value.before : null);
	const after = singleLine("after" in value ? value.after : null);
	if (!after) return null;
	return before ? { before, after } : { after };
}

/** The parts under the title. Each one can be absent. */
export const SummaryPartsSchema = z.object({
	why: SummaryTextSchema,
	beforeAfter: bulletsSchema(3, parseDifference),
	notObvious: bulletsSchema(2, (value) => singleLine(value) || null),
});
export type SummaryParts = z.infer<typeof SummaryPartsSchema>;

export const SummaryTextsSchema = SummaryPartsSchema.extend({
	title: SummaryTextSchema,
});

export function hasSummaryParts({
	why,
	beforeAfter,
	notObvious,
}: SummaryParts): boolean {
	return Boolean(why || beforeAfter?.length || notObvious?.length);
}
