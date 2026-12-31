import { ChevronDown } from "lucide-react";
import { Button } from "./ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "./ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface FileSummaryProps {
	title: string;
	description?: string;
	open: boolean;
	onOpenChange?: (open: boolean) => void;
}

export function FileSummary({
	title,
	description,
	open,
	onOpenChange,
}: FileSummaryProps) {
	if (!description) {
		return (
			<h3
				data-file-summary=""
				className="border-b px-4 py-2 text-sm font-semibold break-words"
			>
				{title}
			</h3>
		);
	}
	return (
		<Collapsible
			data-file-summary=""
			className="min-w-0 border-b px-4 py-1"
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
						{open ? "Hide description" : "Show description"}
					</TooltipContent>
				</Tooltip>
			</h3>
			<CollapsibleContent>
				<p className="max-w-prose pt-1 pb-2 pl-6 text-sm break-words">
					{description}
				</p>
			</CollapsibleContent>
		</Collapsible>
	);
}
