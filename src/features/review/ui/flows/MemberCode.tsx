import { Fragment } from "react";
import { Button } from "../components/ui/button";
import { useFlowsContext } from "./context";
import { shortPaths } from "./link-lines";
import {
	listOf,
	type MemberElsewhere,
	type MemberSection,
	stepsIn,
} from "./member-code";
import { placeKey } from "./model";
import { StepLink } from "./parts";

/** The row above the code of a member. It names the steps that changed this code. */
export function MemberTitle({
	section,
	stepId,
	onShowRest,
}: {
	section: MemberSection;
	/** The step that declares the member. */
	stepId: string;
	onShowRest?: () => void;
}) {
	const { model } = useFlowsContext();
	const { endLine, linesLeft, names } = section;
	const steps = stepsIn(model, { ...section, endLine: endLine + linesLeft });
	const others = steps.filter(({ id }) => id !== stepId);
	return (
		<div
			data-implementation={section.id}
			className="flex min-w-0 flex-wrap items-baseline gap-x-3 font-sans whitespace-normal"
		>
			<span>
				Implementation of{" "}
				<span className="font-mono text-foreground">{listOf(names)}</span>
			</span>
			{others.length > 0 ? (
				others.map((step) => <StepLink key={step.id} step={step} />)
			) : (
				<span>
					{steps.length > 0 ? "In this step" : "Not changed in this PR"}
				</span>
			)}
			{linesLeft > 0 && onShowRest ? (
				<Button
					type="button"
					variant="link"
					size="xs"
					className="h-auto px-0"
					onClick={onShowRest}
				>
					Show {linesLeft} more lines of it
				</Button>
			) : null}
		</div>
	);
}

/** Says where the code of a member is, when the view cannot show it here. */
export function MembersElsewhere({
	members,
}: {
	members: readonly MemberElsewhere[];
}) {
	const { model } = useFlowsContext();
	if (members.length === 0) return null;
	const names = shortPaths(
		members.flatMap(({ places }) => places.map(({ path }) => path)),
	);
	return (
		<ul className="space-y-0.5 px-4 py-1.5 text-xs text-muted-foreground">
			{members.map(({ name, places }) => (
				<li key={`${name} ${places[0]?.path}:${places[0]?.startLine}`}>
					{places.length > 1
						? `${places.length} places implement `
						: places[0]?.isCode
							? "Another file implements "
							: "The code analysis found only a type for "}
					<span className="font-mono text-foreground">{name}</span>:{" "}
					{places.map((place, index) => {
						const { path, startLine } = place;
						const [step] = stepsIn(model, place);
						return (
							<Fragment key={placeKey({ path, line: startLine })}>
								{index > 0 ? ", " : ""}
								<span className="font-mono break-all">
									{names.get(path)}:{startLine}
								</span>
								{step ? (
									<>
										{" "}
										<StepLink step={step} />
									</>
								) : null}
							</Fragment>
						);
					})}
				</li>
			))}
		</ul>
	);
}
