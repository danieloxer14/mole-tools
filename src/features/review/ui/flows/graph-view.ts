import { useMemo, useState } from "react";

const VIEW_KEY = "flows-graph";

type Folds = ReadonlySet<string>;

export interface GraphView {
	/** The user wants the graph. A tab that is not a flow still shows the code. */
	isWanted: boolean;
	setWanted: (isWanted: boolean) => void;
	/** The open folds of each flow where the user changed them. */
	folds: Readonly<Record<string, Folds>>;
	setFolds: (flowId: string, folds: Folds) => void;
}

/** The choice between the graph and the code. It is the same for every flow. */
export function useGraphView(): GraphView {
	const [isWanted, setWanted] = useState(
		() => sessionStorage.getItem(VIEW_KEY) === "true",
	);
	const [folds, setFolds] = useState<GraphView["folds"]>({});
	return useMemo(
		() => ({
			isWanted,
			setWanted: (next) => {
				setWanted(next);
				sessionStorage.setItem(VIEW_KEY, String(next));
			},
			folds,
			setFolds: (flowId, next) =>
				setFolds((all) => ({ ...all, [flowId]: next })),
		}),
		[isWanted, folds],
	);
}
