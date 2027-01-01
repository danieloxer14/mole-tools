import { cn } from "cn";
import { ChevronDown, Search } from "lucide-react";
import { useState } from "react";
import type { PrOption } from "../../../analytics/dashboard/model";
import { controlValue } from "../../api-json";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import {
	NativeSelect,
	NativeSelectOption,
} from "../../components/ui/native-select";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "../../components/ui/popover";
import { type Chosen, shortId, TIMES } from "./filter";
import { count } from "./format";

/** The filters of the full dashboard. Both must be true. */
export function Filters({
	chosen,
	prs,
	currentPr,
	onChange,
}: {
	chosen: Chosen;
	prs: readonly PrOption[];
	currentPr: string | null;
	onChange: (change: Partial<Chosen>) => void;
}) {
	const isThisPr = chosen.prs?.length === 1 && chosen.prs[0] === currentPr;
	return (
		<div className="flex flex-wrap items-center gap-2">
			<NativeSelect
				size="sm"
				aria-label="Time"
				value={chosen.time}
				onChange={(event) => {
					const time = TIMES.find(({ id }) => id === controlValue(event));
					if (time) onChange({ time: time.id });
				}}
			>
				{TIMES.map(({ id, label }) => (
					<NativeSelectOption key={id} value={id}>
						{label}
					</NativeSelectOption>
				))}
			</NativeSelect>
			{chosen.time === "custom" ? (
				<>
					<Input
						type="date"
						aria-label="From"
						className="h-8 w-36"
						value={chosen.first}
						max={chosen.last || undefined}
						onChange={(event) => onChange({ first: controlValue(event) })}
					/>
					<Input
						type="date"
						aria-label="To, with this day"
						className="h-8 w-36"
						value={chosen.last}
						min={chosen.first || undefined}
						onChange={(event) => onChange({ last: controlValue(event) })}
					/>
				</>
			) : null}
			<PrFilter
				chosen={chosen.prs}
				prs={prs}
				onChange={(next) => onChange({ prs: next })}
			/>
			<Button
				type="button"
				variant={isThisPr ? "secondary" : "ghost"}
				size="sm"
				aria-pressed={isThisPr}
				disabled={currentPr === null}
				onClick={() =>
					onChange({ prs: isThisPr || !currentPr ? null : [currentPr] })
				}
			>
				This PR
			</Button>
		</div>
	);
}

function PrFilter({
	chosen,
	prs,
	onChange,
}: {
	chosen: readonly string[] | null;
	prs: readonly PrOption[];
	onChange: (prs: string[] | null) => void;
}) {
	const [search, setSearch] = useState("");
	const words = search.toLowerCase().split(/\s+/).filter(Boolean);
	const found = prs.filter(({ id, name }) => {
		const text = `${name ?? ""} ${id}`.toLowerCase();
		return words.every((word) => text.includes(word));
	});
	const only = chosen?.length === 1 ? chosen[0] : undefined;
	const toggle = (id: string) => {
		const next = chosen?.includes(id)
			? chosen.filter((each) => each !== id)
			: [...(chosen ?? []), id];
		onChange(next.length > 0 ? next : null);
	};
	return (
		<Popover onOpenChange={(open) => open && setSearch("")}>
			<PopoverTrigger
				render={
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="max-w-72"
						aria-label="Pull requests"
					/>
				}
			>
				<span className="truncate">
					{chosen === null
						? "All PRs"
						: only
							? (prs.find(({ id }) => id === only)?.name ?? shortId(only))
							: count(chosen.length, "PR")}
				</span>
				<ChevronDown aria-hidden />
			</PopoverTrigger>
			<PopoverContent className="w-96">
				<div className="relative">
					<Search
						aria-hidden
						className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
					/>
					<Input
						aria-label="Search PRs"
						placeholder="Name, number or repository"
						className="pl-9"
						value={search}
						onChange={(event) => setSearch(controlValue(event))}
					/>
				</div>
				<div className="flex items-center justify-between py-2 pl-1 text-xs text-muted-foreground">
					{chosen === null
						? `All ${count(prs.length, "PR")}`
						: `${chosen.length} of ${count(prs.length, "PR")}`}
					<Button
						type="button"
						variant="ghost"
						size="xs"
						onClick={() => onChange(null)}
					>
						All PRs
					</Button>
				</div>
				<ul className="max-h-80 overflow-y-auto">
					{found.map(({ id, name, hasData }) => (
						<li key={id}>
							<label
								htmlFor={`pr ${id}`}
								className={cn(
									"flex items-start gap-2.5 rounded-xl px-2 py-1.5 hover:bg-accent",
									!hasData && "text-muted-foreground",
								)}
							>
								<Checkbox
									id={`pr ${id}`}
									aria-label={`${name ?? ""} ${shortId(id)}`}
									className="mt-0.5"
									checked={chosen?.includes(id) ?? false}
									onCheckedChange={() => toggle(id)}
								/>
								<span className="min-w-0">
									<span className="block truncate">{name ?? id}</span>
									<span className="block truncate text-xs text-muted-foreground">
										{shortId(id)}
										{hasData ? "" : " · nothing in this range"}
									</span>
								</span>
							</label>
						</li>
					))}
				</ul>
				{found.length === 0 ? (
					<p className="px-2 pb-2 text-muted-foreground">No PR found</p>
				) : null}
			</PopoverContent>
		</Popover>
	);
}
