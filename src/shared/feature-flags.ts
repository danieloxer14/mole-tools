import { z } from "zod";

export const FEATURE_FLAGS = [
	{
		id: "one-pager",
		label: "One pager",
		description:
			"Switch Overview between the MR description and an agent-written one-page summary of the MR, with a chat agent that answers questions and, with Claude or Codex, can edit the summary in place.",
		defaultEnabled: false,
	},
	{
		id: "flows",
		label: "Flows",
		description:
			"Follow what a user does through the changed code, one small step at a time, in a third main view beside Overview and Code. A button starts the agent that makes the flows.",
		defaultEnabled: false,
	},
	{
		id: "grouped-flows",
		label: "Grouped flows (experiment)",
		description:
			"In Flows, show flows that share steps as one path with branches, so you review each shared step once. It uses the flows that you have, and starts no agent.",
		defaultEnabled: false,
		requires: "flows",
	},
	{
		id: "analytics",
		label: "Analytics",
		description:
			"Record what you do in a review, such as the time on each file, to compare Flows with Layers and Files. The names of pull requests and files are in it, and no code or comments. It stays on this computer.",
		defaultEnabled: false,
	},
] as const;

export type FeatureFlagId = (typeof FEATURE_FLAGS)[number]["id"];
const FEATURE_FLAG_IDS = FEATURE_FLAGS.map((flag) => flag.id) as [
	FeatureFlagId,
	...FeatureFlagId[],
];
export const FeatureFlagIdSchema = z.enum(FEATURE_FLAG_IDS);

export type FeatureFlagValues = Record<FeatureFlagId, boolean>;

export interface FeatureFlagView {
	id: FeatureFlagId;
	label: string;
	description: string;
	enabled: boolean;
	/** This flag does nothing while that one is off. */
	requires?: FeatureFlagId;
}

export function defaultFeatureFlagValues(): FeatureFlagValues {
	return Object.fromEntries(
		FEATURE_FLAGS.map((flag) => [flag.id, flag.defaultEnabled]),
	) as FeatureFlagValues;
}

export function featureFlagViews(values: FeatureFlagValues): FeatureFlagView[] {
	return FEATURE_FLAGS.map((flag) => ({
		id: flag.id,
		label: flag.label,
		description: flag.description,
		enabled: values[flag.id],
		...("requires" in flag ? { requires: flag.requires } : {}),
	}));
}
