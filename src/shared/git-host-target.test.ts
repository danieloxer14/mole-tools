import { describe, expect, test } from "bun:test";
import { gitHostTargetForReview } from "./git-host-target";

describe("gitHostTargetForReview", () => {
	const ref = { host: "ghe.example.com", projectPath: "o/r", iid: 42 };

	test("preserves GitHub review host", () => {
		expect(gitHostTargetForReview("github", ref)).toEqual({
			provider: "github",
			host: "ghe.example.com",
		});
	});

	test("returns GitLab target", () => {
		expect(gitHostTargetForReview("gitlab", ref)).toEqual({
			provider: "gitlab",
		});
	});
});
