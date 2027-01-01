import { commit } from "../features/commit";
import { reviewFeature } from "../features/review";
import type { Feature } from "./feature";

export const features: Feature[] = [commit, reviewFeature];
