import { cn } from "cn";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { hasSummaryParts, type SummaryParts } from "../../summary-texts";
import { Button } from "./ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "./ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export interface FileSummaryTexts extends SummaryParts {
	title: string;
}

interface FileSummaryProps extends SummaryParts {
	title: ReactNode;
	open: boolean;
	onOpenChange?: (open: boolean) => void;
	/** The level under the heading of the page around it. */
	heading?: "h2" | "h3";
	className?: string;
}

function Part({ label, children }: { label: string; children: ReactNode }) {
	return (
		<>
			<dt className="text-xs leading-5 font-medium text-muted-foreground">
				{label}
			</dt>
			<dd className="mb-2 min-w-0 max-w-prose last:mb-0">{children}</dd>
		</>
	);
}

const LIST_CLASS_NAME = "list-disc space-y-1 pl-4";

/** The parts that the texts have, without the title. */
export function SummaryDetails({
	why,
	beforeAfter = [],
	notObvious = [],
	className,
}: SummaryParts & { className?: string }) {
	return (
		<dl
			className={cn(
				"grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 text-sm leading-5 break-words",
				className,
			)}
		>
			{why ? <Part label="Why">{why}</Part> : null}
			{beforeAfter.length > 0 ? (
				<Part label="Before and after">
					<ul className={LIST_CLASS_NAME}>
						{beforeAfter.map(({ before, after }) => (
							<li key={after}>
								{after}
								{before ? (
									<span className="text-muted-foreground"> {before}</span>
								) : null}
							</li>
						))}
					</ul>
				</Part>
			) : null}
			{notObvious.length > 0 ? (
				<Part label="Not obvious">
					<ul className={LIST_CLASS_NAME}>
						{notObvious.map((fact) => (
							<li key={fact}>{fact}</li>
						))}
					</ul>
				</Part>
			) : null}
		</dl>
	);
}

/** The title of a file or a step. A press shows the parts. */
export function FileSummary({
	title,
	open,
	onOpenChange,
	heading: Heading = "h3",
	className,
	...parts
}: FileSummaryProps) {
	if (!hasSummaryParts(parts)) {
		return (
			<Heading
				data-file-summary=""
				className={cn(className, "py-2 text-sm font-semibold break-words")}
			>
				{title}
			</Heading>
		);
	}
	return (
		<Collapsible
			data-file-summary=""
			className={cn(className, "py-1")}
			open={open}
			onOpenChange={onOpenChange}
		>
			<Heading className="flex min-w-0">
				<Tooltip>
					<TooltipTrigger
						render={
							<CollapsibleTrigger
								render={
									<Button
										type="button"
										variant="ghost"
										size="sm"
										className="group -ml-2 h-auto min-h-8 min-w-0 max-w-full shrink justify-start gap-2 px-2 py-1 text-left font-semibold aria-expanded:bg-transparent"
									/>
								}
							/>
						}
					>
						<ChevronDown
							className="-rotate-90 text-muted-foreground transition-transform duration-200 ease-out group-data-[panel-open]:rotate-0"
							aria-hidden
						/>
						<span className="min-w-0 truncate group-data-[panel-open]:break-words group-data-[panel-open]:whitespace-normal">
							{title}
						</span>
					</TooltipTrigger>
					<TooltipContent side="bottom">
						{open ? "Hide details" : "Show details"}
					</TooltipContent>
				</Tooltip>
			</Heading>
			<CollapsibleContent>
				<SummaryDetails
					{...parts}
					className="mt-1 mb-2 ml-6 max-h-[clamp(4rem,40dvh-6rem,16rem)] overflow-y-auto"
				/>
			</CollapsibleContent>
		</Collapsible>
	);
}
