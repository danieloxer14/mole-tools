import { useRef } from "react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
} from "../components/ui/dropdown-menu";
import { importanceTitle } from "../importance";
import { useFlowsContext } from "./context";
import { shortPaths } from "./link-lines";
import { ImportanceEdge, StepName } from "./parts";
import { type Source, usePointing, usePointingStore } from "./pointing";

/** The steps of a line or a name that leads to more than one. */
export function LinkList() {
	const { model, status, move } = useFlowsContext();
	const store = usePointingStore();
	const list = usePointing((state) => state.list);
	// It keeps its options while it closes.
	const last = useRef(list);
	last.current = list ?? last.current;
	const shown = last.current;
	if (!shown) return null;
	const options = shown.targets.flatMap((target) => {
		const step = model.byId.get(target.stepId);
		return step ? [{ target, step }] : [];
	});
	const pathOf = ({ target, step }: (typeof options)[number]) =>
		target.other?.path ?? step.paths[0] ?? "";
	const names = shortPaths(options.map(pathOf));
	return (
		<DropdownMenu
			open={list !== null}
			// The pointer can go into the preview, which is not a part of the menu.
			modal={false}
			onOpenChange={(isOpen, details) => {
				if (isOpen) return;
				const { target } = details.event;
				if (target instanceof Element && target.closest("[data-preview]"))
					return details.cancel();
				store.send({ type: "closeList" });
			}}
		>
			<DropdownMenuContent
				data-link-list
				anchor={shown.anchor}
				// After a press elsewhere, the line must not stay strong.
				finalFocus={(by) =>
					by === "keyboard" && shown.anchor instanceof HTMLElement
						? shown.anchor
						: false
				}
				className="w-96 max-w-(--available-width) space-y-0.5 rounded-xl"
			>
				{options.map((option) => {
					const { target, step } = option;
					const importance = status.get(step.id)?.importance;
					const source: Source = { kind: "option", line: shown.line, target };
					const enter = () =>
						store.send({
							type: "enter",
							source,
							anchor: shown.anchor,
							canOpen: true,
						});
					return (
						<DropdownMenuItem
							key={step.id}
							className="overflow-hidden rounded-md py-1.5 pl-4"
							onPointerEnter={enter}
							onPointerMove={enter}
							onPointerLeave={() => store.send({ type: "leave" })}
							onFocus={enter}
							onClick={() =>
								move({
									type: "open",
									stepId: step.id,
									line: target.other ?? undefined,
								})
							}
						>
							{importance ? <ImportanceEdge score={importance.score} /> : null}
							<span className="min-w-0 flex-1">
								<span className="block text-xs font-normal text-muted-foreground">
									{target.word}
								</span>
								<StepName step={step} />
								<span className="block truncate font-mono text-xs font-normal text-muted-foreground">
									{names.get(pathOf(option))}
								</span>
								{importance ? (
									<span className="sr-only">
										{importanceTitle(importance.score)}
									</span>
								) : null}
							</span>
						</DropdownMenuItem>
					);
				})}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
