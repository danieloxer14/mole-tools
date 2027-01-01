import { type ReactNode, useMemo, useState } from "react";
import { splitSourceLines } from "../../../../shared/diff-context";
import type { DiffHunk } from "../../../../shared/diff-parse";
import {
	changedLineOf,
	filePath,
	hasLine,
	type StepFile,
	withMoreLines,
} from "../../flows/step-lines";
import { useShownStep } from "../analytics/use-observer";
import { findMatches } from "../components/find";
import { Alert } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { ViewedCheckbox } from "../components/ViewedCheckbox";
import { DiffHeader, publishToSection } from "../diff/DiffHeader";
import { DiffTable } from "../diff/DiffTable";
import { discussionMatchesDiff } from "../diff/DiscussionCard";
import type { ContestImportanceHandler, DiffComments } from "../diff/types";
import { useCollapsedDiscussions } from "../diff/use-collapsed-discussions";
import { useFind } from "../diff/use-find";
import { confirmLargeFile } from "../file-contents";
import { useFlowsContext } from "./context";
import { useFileSource } from "./file-source";
import { toLineMark } from "./LinkedLine";
import { linkLines } from "./link-lines";
import { MembersElsewhere, MemberTitle } from "./MemberCode";
import { listOf, type MemberSection, memberSections } from "./member-code";
import {
	discussionLine,
	draftLine,
	type StepView,
	stepsWithSpan,
} from "./model";
import { WithHint } from "./parts";
import { usePointingStore } from "./pointing";

const IMPORT = /^\s*(import\b|export\b.*\bfrom\b|$)/;

/** A part that only changes imports. It starts folded, so the real code is first. */
const isImportPart = ({ lines }: DiffHunk): boolean =>
	lines.every(({ kind, text }) => kind === "context" || IMPORT.test(text));

const NO_COMMENTS: DiffComments = {};

/** The code of a step. Each file has its own header, and the first has the mark. */
export function StepDiff({
	step,
	tests,
}: {
	step: StepView;
	/** The button to the tests. Only the open step has it, and not its tests. */
	tests?: ReactNode;
}) {
	const { codeOf } = useFlowsContext();
	// A file with no text has only its name to show.
	useShownStep(step.id, step.step.files.length > 0);
	return (
		<>
			{codeOf(step).map((file, index) => (
				<StepFileDiff
					key={filePath(file.file)}
					step={step}
					{...file}
					isFirst={index === 0}
					tests={tests}
				/>
			))}
			{step.step.files.length > 0 ? (
				<ul className="space-y-1 border-t px-4 py-3 font-mono text-xs">
					{step.step.files.map(({ path, reason }) => (
						<li key={path}>
							{path} <span className="text-muted-foreground">({reason})</span>
						</li>
					))}
				</ul>
			) : null}
		</>
	);
}

function StepFileDiff({
	step,
	file,
	parts,
	insertions,
	deletions,
	isFirst,
	tests,
}: StepFile & { step: StepView; isFirst: boolean; tests?: ReactNode }) {
	const isOpenStep = tests !== undefined;
	const {
		host,
		model,
		status,
		diff,
		outOfDate,
		scores,
		setViewed,
		showsGraph,
	} = useFlowsContext();
	// The drafts and discussions are on lines of the newer revision.
	const comments = outOfDate ? NO_COMMENTS : host.comments;
	const { discussions = [], onFileTag } = comments;
	const path = filePath(file);
	const contents = useFileSource(file);
	const [wholeFile, setWholeFile] = useState(false);
	const isLong =
		parts.reduce((sum, { lines }) => sum + lines.length, 0) >
		host.largeFileLineThreshold;
	const [isOpened, setOpened] = useState(false);
	const isOpen = !isLong || isOpened;
	useShownStep(step.id, isOpen);
	const find = useFind({
		onQueryChange: (query) => {
			if (query !== "") setOpened(true);
		},
		matchesFor: (query) => findMatches(file, contents.text, query, true),
		hasShortcut: isFirst && isOpenStep && !showsGraph,
	});
	const collapsedDiscussions = useCollapsedDiscussions(comments);
	const discussionIds = discussions
		.filter((discussion) => discussionMatchesDiff(discussion, file))
		.map(({ id }) => id);
	const imports = useFoldedImports({ file, parts }, comments);
	const store = usePointingStore();
	const linked = useMemo(
		() => linkLines(step, path, (id) => model.byId.get(id)?.label ?? ""),
		[step, path, model],
	);
	const marks = useMemo(
		() =>
			new Map(
				[...linked].map(([line, links]) => [line, toLineMark(links, store)]),
			),
		[linked, store],
	);
	const members = useMembers(step, path);
	const { sections, folded, elsewhere } = members;
	// A name can be declared on a line that the PR did not change, and the same goes for
	// the code behind a member.
	const { parts: shown, starts } = useMemo(
		() =>
			contents.text === null
				? { parts: imports.parts, starts: NO_SECTIONS }
				: withMoreLines(
						{ file, parts: imports.parts },
						contents.text,
						[...linked.keys()],
						sections,
					),
		[file, imports.parts, contents.text, linked, sections],
	);
	const importance = useMemo(
		() =>
			scores?.flatMap(({ path: scored, spans }, fileIndex) =>
				scored === path
					? spans.map((span, spanIndex) => ({ ...span, fileIndex, spanIndex }))
					: [],
			),
		[scores, path],
	);
	const contest: ContestImportanceHandler = (span, focusAfter) => {
		const count = stepsWithSpan(model, diff, path, span);
		host.onContestImportance(
			{
				path,
				span,
				note: count > 1 ? `This score is used by ${count} steps.` : undefined,
			},
			focusAfter,
		);
	};
	const changeWholeFile = (isWhole: boolean) => {
		const lineCount =
			contents.text === null ? 0 : splitSourceLines(contents.text).length;
		if (
			isWhole &&
			lineCount > host.largeFileLineThreshold &&
			!confirmLargeFile(lineCount)
		)
			return;
		setOpened(true);
		setWholeFile(isWhole);
	};
	return (
		<section
			aria-label={path}
			data-diff-scroll=""
			// The floating agent panel covers the right side of the header.
			className="min-w-0 [&>header]:pr-[calc(1rem+var(--agent-panel-cover,0px))]"
		>
			<DiffHeader
				ref={publishToSection}
				path={path}
				onOpenPath={() => host.onOpenCode(path)}
				counts={{ insertions, deletions }}
				find={find.box}
				layout={{ value: host.diffMode, onChange: host.onDiffModeChange }}
				scope={
					// An old version of the file is not there to show.
					file.status === "modified" && !outOfDate
						? {
								value: wholeFile ? "whole-file" : "diff-only",
								onChange: (value) => changeWholeFile(value === "whole-file"),
							}
						: undefined
				}
				onTagFile={onFileTag ? () => onFileTag(path) : undefined}
				comments={
					isOpen && discussionIds.length > 0
						? {
								areCollapsed: discussionIds.every((id) =>
									collapsedDiscussions.ids.has(id),
								),
								onToggle: () => collapsedDiscussions.toggleAll(discussionIds),
							}
						: undefined
				}
				controls={
					isFirst ? (
						<>
							{tests}
							<WithHint
								hint={`Mark this ${isOpenStep ? "step" : "test"} as viewed`}
								shortcut={isOpenStep ? "V" : undefined}
							>
								<ViewedCheckbox
									viewed={status.get(step.id)?.viewed ?? false}
									onViewedChange={(viewed) => setViewed([step.id], viewed)}
								/>
							</WithHint>
						</>
					) : null
				}
			/>
			{contents.error ? (
				<Alert variant="destructive">{contents.error}</Alert>
			) : null}
			{isOpen ? (
				<>
					{imports.foldedLines > 0 && !wholeFile ? (
						<button
							type="button"
							className="block w-full bg-diff-hunk-bg p-2 text-left font-mono text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
							onClick={imports.unfold}
						>
							Show {imports.foldedLines} changed import{" "}
							{imports.foldedLines === 1 ? "line" : "lines"}
						</button>
					) : null}
					{folded.length > 0 && contents.text !== null ? (
						<Button
							type="button"
							variant="link"
							size="xs"
							className="h-auto max-w-full justify-start px-4 py-1.5 text-left whitespace-normal"
							onClick={members.showAll}
						>
							Show the implementation of {listOf(folded)}
						</Button>
					) : null}
					<MembersElsewhere members={elsewhere} />
					<DiffTable
						titleOf={(part) => {
							const section = starts.get(part);
							return section ? (
								<MemberTitle
									section={section}
									stepId={step.id}
									onShowRest={() => members.showWhole(section.id)}
								/>
							) : null;
						}}
						file={file}
						parts={wholeFile ? parts : shown}
						decorate={(line) => {
							const place = changedLineOf(file, line);
							return {
								isOwn: place ? hasLine(step.step, place) : undefined,
								mark: marks.get(line.newLine ?? 0),
							};
						}}
						mode={host.diffMode}
						fileContents={contents.text}
						wholeFile={wholeFile}
						find={find.render}
						comments={comments}
						collapsedDiscussions={collapsedDiscussions}
						importance={importance}
						// The server only changes scores of the review's revision.
						onContestImportance={outOfDate ? undefined : contest}
					/>
				</>
			) : (
				<div className="flex flex-col items-center gap-2 p-8 text-sm text-muted-foreground">
					<p>Large diff collapsed after {host.largeFileLineThreshold} lines.</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => setOpened(true)}
					>
						Expand diff
					</Button>
				</div>
			)}
		</section>
	);
}

const NO_SECTIONS: ReadonlyMap<DiffHunk, MemberSection> = new Map();

/** The code behind the members of the types in this file, as far as the user opened it. */
function useMembers({ members }: StepView, path: string) {
	const [showAll, setShowAll] = useState(false);
	const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
	const shown = useMemo(
		() => memberSections(members, path, { showAll, whole }),
		[members, path, showAll, whole],
	);
	return {
		...shown,
		showAll: () => setShowAll(true),
		showWhole: (id: string) => setWhole((ids) => new Set(ids).add(id)),
	};
}

/** Import changes are folded, when the step has other changes and no comment is there. */
function useFoldedImports(
	{ file, parts }: Pick<StepFile, "file" | "parts">,
	{ drafts = [], discussions = [] }: DiffComments,
) {
	const [isUnfolded, setUnfolded] = useState(false);
	const commented = [
		...drafts.map(draftLine),
		...discussions.map((each) => discussionLine(each, [file])),
	];
	const hasComment = ({ lines }: DiffHunk) =>
		commented.some(
			(place) =>
				place !== null &&
				place.path === (place.side === "new" ? file.newPath : file.oldPath) &&
				lines.some(
					({ newLine, oldLine }) =>
						(place.side === "new" ? newLine : oldLine) === place.line,
				),
		);
	const folded =
		isUnfolded || parts.every(isImportPart)
			? []
			: parts.filter((part) => isImportPart(part) && !hasComment(part));
	return {
		parts:
			folded.length === 0
				? parts
				: parts.filter((part) => !folded.includes(part)),
		foldedLines: folded
			.flatMap(({ lines }) => lines)
			.filter(({ kind }) => kind !== "context").length,
		unfold: () => setUnfolded(true),
	};
}
