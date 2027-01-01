import { createContext, type RefObject, useContext } from "react";
import type { HostDiscussion } from "../../../../ports/git-host";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import type { StepFile } from "../../flows/step-lines";
import type { ImportanceFile } from "../../importance";
import type { Draft } from "../../state";
import type { DiffComments, DiffMode } from "../diff/types";
import type { ContestableImportanceSpan } from "../importance";
import type { UseImportanceResult } from "../use-importance";
import type { GraphView } from "./graph-view";
import type { FlowsModel, FlowsStatus, StepView } from "./model";
import type { PlaceAction, PlaceContent, PlaceState } from "./place";

/** What the review app gives to the Flows view. */
export interface FlowsHost {
	token: string;
	/** Grouped flows is on: flows that share steps are one path with branches. */
	groupsFlows?: boolean;
	/** The same drafts, discussions and tags as in Code. */
	comments: DiffComments & {
		drafts: readonly Draft[];
		discussions: readonly HostDiscussion[];
	};
	importance: Pick<
		UseImportanceResult,
		"status" | "files" | "canRetry" | "retry"
	>;
	largeFileLineThreshold: number;
	/** The layout of every diff. The Code view has the same one. */
	diffMode: DiffMode;
	onDiffModeChange: (mode: DiffMode) => void;
	/** If the parts under each title show. The Code view has the same choice. */
	summaryOpen: boolean;
	onSummaryOpenChange: (open: boolean) => void;
	onContestImportance: (
		target: { path: string; span: ContestableImportanceSpan; note?: string },
		focusAfter: HTMLButtonElement,
	) => void;
	/** Shows the Code view, with this file when there is one. */
	onOpenCode: (path?: string) => void;
}

export interface FlowsContextValue {
	host: FlowsHost;
	diff: readonly ParsedFileDiff[];
	/** The flows are older than the review, so they are only there to read. */
	outOfDate: boolean;
	/** The scores for these flows. Null while there are none. */
	scores: readonly ImportanceFile[] | null;
	model: FlowsModel;
	status: FlowsStatus;
	place: PlaceState;
	placeContent: PlaceContent;
	move: (action: PlaceAction) => void;
	setViewed: (stepIds: readonly string[], viewed: boolean) => void;
	graphView: GraphView;
	/** The graph is in the place of the code. */
	showsGraph: boolean;
	/** The element that scrolls the open step. */
	pane: RefObject<HTMLElement | null>;
	/** The last place of the pointer in the window. */
	pointer: RefObject<{ x: number; y: number }>;
	/** The code of a step, also of one that is not open. */
	codeOf: (step: StepView) => readonly StepFile[];
	/** The files that the view asked for. */
	sources: Map<string, Promise<string>>;
}

export const FlowsContext = createContext<FlowsContextValue | null>(null);

export function useFlowsContext(): FlowsContextValue {
	const value = useContext(FlowsContext);
	if (!value) throw new Error("Flows parts must be inside the Flows view");
	return value;
}
