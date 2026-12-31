import { cn } from "cn";
import { ChevronRight, FlaskConical } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { hasSummaryParts } from "../../summary-texts";
import { SummaryDetails } from "../components/FileSummary";
import { ImportanceCircle } from "../components/ImportanceCircle";
import { Button } from "../components/ui/button";
import { useFlowsContext } from "./context";
import type { StepView } from "./model";
import {
	CommentCount,
	LINK_GLOW,
	StepLink,
	StepName,
	ViewedMark,
	WithHint,
} from "./parts";
import {
	isGlowing,
	type Source,
	usePointing,
	usePointingStore,
} from "./pointing";
import { StepDiff } from "./StepDiff";
import { topIn } from "./use-arrival";

/** Opens the tests and goes to them. The second press returns to the same line. */
export function TestsToggle({ step }: { step: StepView }) {
	const { place, move, pane } = useFlowsContext();
	const areOpen = step.tests.every((id) => place.openTests.includes(id));
	const hasGlow = usePointing((state) =>
		step.tests.some((id) => isGlowing(state, id)),
	);
	const leftAt = useRef<number | null>(null);
	// Scrolls after the tests have their new height.
	const goesTo = useRef<"tests" | "code" | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Only this button sets a target, for the next change of the open tests.
	useLayoutEffect(() => {
		const element = pane.current;
		const target = goesTo.current;
		goesTo.current = null;
		if (!element || !target) return;
		if (target === "tests") {
			const tests = element.querySelector("[data-tests]");
			leftAt.current = element.scrollTop;
			if (tests) element.scrollTop = topIn(element, tests);
		} else if (leftAt.current !== null) element.scrollTop = leftAt.current;
	}, [place.openTests]);
	const count = step.tests.length;
	if (count === 0) return null;
	return (
		<WithHint
			hint={areOpen ? "Close the tests and return" : "Go to the tests"}
			shortcut="X"
		>
			<Button
				type="button"
				size="xs"
				variant={areOpen ? "secondary" : "outline"}
				aria-expanded={areOpen}
				aria-keyshortcuts="X"
				aria-label={`${count} ${count === 1 ? "test" : "tests"}`}
				data-tests-toggle
				className={cn(hasGlow && LINK_GLOW)}
				onClick={() => {
					goesTo.current = areOpen ? "code" : "tests";
					move({ type: "setTestsOpen", testIds: step.tests, open: !areOpen });
				}}
			>
				<FlaskConical aria-hidden />
				{count}
			</Button>
		</WithHint>
	);
}

/** The tests of the open step. Each one can be opened and reviewed here. */
export function StepTests({ step }: { step: StepView }) {
	const { model, status, place, setViewed } = useFlowsContext();
	const viewsOf = (ids: readonly string[]) =>
		ids.flatMap((id) => model.byId.get(id) ?? []);
	const tests = viewsOf(step.tests);
	const others = viewsOf(step.alsoTestedBy);
	const left = step.tests.filter((id) => !status.get(id)?.viewed);
	if (tests.length + others.length === 0) return null;
	return (
		<section
			aria-label="Tests for this code"
			data-tests
			className="space-y-2 border-t py-3"
		>
			{tests.length > 0 ? (
				<>
					<div className="flex items-center gap-2 px-4 text-xs">
						<h3 className="font-medium">Tests for this code</h3>
						<span className="flex-1 text-muted-foreground">
							{left.length === 0
								? "All viewed"
								: `${left.length} of ${tests.length} left`}
						</span>
						{left.length > 0 ? (
							<Button
								type="button"
								variant="ghost"
								size="xs"
								onClick={() => setViewed(left, true)}
							>
								Mark {left.length === 1 ? "it" : `all ${left.length}`} as viewed
							</Button>
						) : null}
					</div>
					<ul className="divide-y border-y">
						{tests.map((test) => (
							<TestItem
								key={test.id}
								test={test}
								isOpen={place.openTests.includes(test.id)}
							/>
						))}
					</ul>
				</>
			) : null}
			{others.length > 0 ? (
				<div className="flex min-w-0 flex-wrap items-baseline gap-x-3 px-4 text-xs">
					<span className="text-muted-foreground">Also tested by</span>
					{others.map((test) => (
						<StepLink key={test.id} step={test} />
					))}
				</div>
			) : null}
		</section>
	);
}

function TestItem({ test, isOpen }: { test: StepView; isOpen: boolean }) {
	const { status, move } = useFlowsContext();
	const store = usePointingStore();
	const source = useMemo(
		(): Source => ({ kind: "card", stepId: test.id }),
		[test.id],
	);
	const hasGlow = usePointing((state) => isGlowing(state, test.id));
	const own = status.get(test.id);
	const { texts } = test.step;
	const enter = (anchor: Element) =>
		// The test opens here, so it needs no preview.
		store.send({ type: "enter", source, anchor, canOpen: false });
	const leave = () => store.send({ type: "leave" });
	return (
		<li data-test={test.id}>
			<button
				type="button"
				aria-expanded={isOpen}
				onPointerEnter={({ currentTarget }) => enter(currentTarget)}
				onPointerLeave={leave}
				onFocus={({ currentTarget }) => enter(currentTarget)}
				onBlur={leave}
				className={cn(
					"relative flex w-full min-w-0 items-center gap-2 px-4 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
					hasGlow && [LINK_GLOW, "z-10"],
				)}
				onClick={() =>
					move({ type: "setTestsOpen", testIds: [test.id], open: !isOpen })
				}
			>
				<ChevronRight
					aria-hidden
					className={cn("size-3.5 shrink-0", isOpen && "rotate-90")}
				/>
				<span className="min-w-0 flex-1 font-medium">
					<StepName step={test} />
				</span>
				{own ? <CommentCount status={own} /> : null}
				{own?.viewed ? <ViewedMark /> : null}
				{own?.importance ? (
					<ImportanceCircle rating={own.importance} inButton />
				) : null}
			</button>
			{isOpen ? (
				<>
					<div className="space-y-1 px-4 pb-2.5">
						{texts && hasSummaryParts(texts) ? (
							<SummaryDetails {...texts} />
						) : null}
						<UsedSteps step={test} />
					</div>
					<StepDiff step={test} />
				</>
			) : null}
		</li>
	);
}

/** The other steps that a test needs. They are closed at first. */
function UsedSteps({ step: { needs } }: { step: StepView }) {
	const { model } = useFlowsContext();
	const [isOpen, setOpen] = useState(false);
	if (needs.length === 0) return null;
	return isOpen ? (
		<div className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-xs">
			<span className="text-muted-foreground">Uses</span>
			{needs.flatMap(({ stepId }) => {
				const step = model.byId.get(stepId);
				return step ? [<StepLink key={stepId} step={step} />] : [];
			})}
		</div>
	) : (
		<Button
			type="button"
			variant="ghost"
			size="xs"
			className="-ml-2"
			onClick={() => setOpen(true)}
		>
			Uses {needs.length} other {needs.length === 1 ? "step" : "steps"}
		</Button>
	);
}
