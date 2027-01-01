import { commit } from "../features/commit";
import { mergeRequest } from "../features/merge-request";
import { reviewFeature } from "../features/review";
import type { Feature } from "./feature";

export const features: Feature[] = [commit, mergeRequest, reviewFeature];
