import { cn } from "cn";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import type { FileDifference } from "../../importance";
import { Button } from "./ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "./ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export interface FileSummaryTexts {
	title: string;
	why?: string;
	beforeAfter?: readonly FileDifference[];
	notObvious?: readonly string[];
}

interface FileSummaryProps extends FileSummaryTexts {
	open: boolean;
	onOpenChange?: (open: boolean) => void;
}

/** A full-width last row of the wrapping, padded file header. */
const ROW_CLASS_NAME =
	"-mx-4 -mb-2 min-w-0 basis-[calc(100%+2rem)] border-t px-4";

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

/** Belongs inside the sticky file header, so it stays visible with it. */
export function FileSummary({
	title,
	why,
	beforeAfter = [],
	notObvious = [],
	open,
	onOpenChange,
}: FileSummaryProps) {
	if (!why && beforeAfter.length === 0 && notObvious.length === 0) {
		return (
			<h3
				data-file-summary=""
				className={cn(ROW_CLASS_NAME, "py-2 text-sm font-semibold break-words")}
			>
				{title}
			</h3>
		);
	}
	return (
		<Collapsible
			data-file-summary=""
			className={cn(ROW_CLASS_NAME, "py-1")}
			open={open}
			onOpenChange={onOpenChange}
		>
			<h3 className="flex min-w-0">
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
			</h3>
			<CollapsibleContent>
				<dl className="mt-1 mb-2 ml-6 grid max-h-[clamp(4rem,40dvh-6rem,16rem)] grid-cols-[auto_minmax(0,1fr)] gap-x-4 overflow-y-auto text-sm leading-5 break-words">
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
			</CollapsibleContent>
		</Collapsible>
	);
}
