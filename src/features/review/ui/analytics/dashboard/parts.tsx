import { cn } from "cn";
import { Info as InfoIcon } from "lucide-react";
import {
	type PointerEvent,
	type ReactNode,
	useId,
	useRef,
	useState,
} from "react";
import type { GroupId } from "../../../analytics/dashboard/comparison";
import { Checkbox } from "../../components/ui/checkbox";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "../../components/ui/tooltip";

/** The small parts of the dashboard. */

/** `none` is for values that are about no group. */
export type MarkId = GroupId | "none";
const MODE_COLOURS: Record<MarkId, string> = {
	none: "text-muted-foreground",
	layers: "text-mode-layers",
	files: "text-mode-files",
	flows: "text-mode-flows",
	grouped: "text-mode-grouped",
	mixed: "text-mode-mixed",
};
/** Each group has its own shape, so no colour is needed to read a chart. */
const CIRCLE = "M5 0.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9z";
const SHAPES: Record<MarkId, string> = {
	none: CIRCLE,
	layers: "M1 1h8v8H1z",
	files: "M5 0.5L9.8 9H0.2z",
	flows: CIRCLE,
	grouped: "M3.2 0h3.6v3.2H10v3.6H6.8V10H3.2V6.8H0V3.2h3.2z",
	mixed: "M5 0L10 5L5 10L0 5z",
};

export const MARK_SIZE = 8;

/** The mark of a group. In a chart, `x` is a share of the width, and `y` is in pixels. */
export function Mark({
	group,
	at,
	isHollow = false,
	tip,
}: {
	group: MarkId;
	at?: { x: number; y: number };
	isHollow?: boolean;
	tip?: string;
}) {
	const shape = (
		<path
			d={SHAPES[group]}
			className={cn(
				"stroke-current",
				isHollow ? "fill-card" : "fill-current",
				at && !isHollow && "stroke-card",
			)}
			strokeWidth={isHollow ? 1.8 : 0.8}
		/>
	);
	const half = MARK_SIZE / 2;
	return at ? (
		<svg
			x={`${at.x * 100}%`}
			y={at.y - half}
			width={MARK_SIZE}
			height={MARK_SIZE}
			viewBox="0 0 10 10"
			className={cn("overflow-visible", MODE_COLOURS[group])}
			data-tip={tip}
			aria-hidden="true"
		>
			<g transform="translate(-5 0)">{shape}</g>
		</svg>
	) : (
		<svg
			width={10}
			height={10}
			viewBox="0 0 10 10"
			className={cn("shrink-0 overflow-visible", MODE_COLOURS[group])}
			aria-hidden="true"
		>
			{shape}
		</svg>
	);
}

export function GroupName({
	id,
	label,
	note,
}: {
	id: GroupId;
	label: string;
	note?: string;
}) {
	return (
		<span className="inline-flex min-w-0 items-center gap-1.5">
			<Mark group={id} />
			<span className="truncate">{label}</span>
			{note ? (
				<span className="shrink-0 text-muted-foreground tabular-nums">
					{note}
				</span>
			) : null}
		</span>
	);
}

/** Says how a number is made. Also for the keyboard. */
export function Info({ about, text }: { about: string; text: string }) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<button
						type="button"
						aria-label={`How ${about} is counted: ${text}`}
						className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30"
					/>
				}
			>
				<InfoIcon className="size-3.5" aria-hidden />
			</TooltipTrigger>
			<TooltipContent>{text}</TooltipContent>
		</Tooltip>
	);
}

export function Card({
	title,
	info,
	action,
	className,
	children,
}: {
	title: string;
	info?: string;
	action?: ReactNode;
	className?: string;
	children: ReactNode;
}) {
	const id = useId();
	return (
		<section
			aria-labelledby={id}
			className={cn(
				"flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4",
				className,
			)}
		>
			<div className="flex min-h-7 flex-wrap items-center gap-x-1.5 gap-y-2">
				<h3 id={id} className="text-sm font-medium">
					{title}
				</h3>
				{info ? <Info about={title} text={info} /> : null}
				{action ? <div className="ml-auto">{action}</div> : null}
			</div>
			<Tips className="flex flex-1 flex-col gap-3">{children}</Tips>
		</section>
	);
}

/** One sentence in place of a chart with no data. */
export function Nothing({ children }: { children: ReactNode }) {
	return (
		<p className="flex min-h-16 flex-1 items-center justify-center text-center text-sm text-balance text-muted-foreground">
			{children}
		</p>
	);
}

export function Switch({
	label,
	isOn,
	onChange,
}: {
	label: string;
	isOn: boolean;
	onChange: (isOn: boolean) => void;
}) {
	const id = useId();
	return (
		<label
			htmlFor={id}
			className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground"
		>
			<Checkbox
				id={id}
				aria-label={label}
				className="border-muted-foreground/50"
				checked={isOn}
				onCheckedChange={(checked) => onChange(checked === true)}
			/>
			{label}
		</label>
	);
}

/** The values of a chart, for the keyboard and for a screen reader. */
export function Values({
	head,
	rows,
	label = "Show the values",
}: {
	head: readonly string[];
	rows: readonly (readonly string[])[];
	label?: string;
}) {
	if (rows.length === 0) return null;
	return (
		<details className="mt-auto text-xs">
			<summary className="w-fit cursor-pointer rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30">
				{label}
			</summary>
			<div className="mt-2 max-h-80 overflow-auto rounded-lg border">
				<table className="w-full border-collapse text-left tabular-nums">
					<thead className="sticky top-0 bg-muted">
						<tr>
							{head.map((name) => (
								<th key={name} scope="col" className="px-2 py-1.5 font-medium">
									{name}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => (
							<tr key={row.join("|")} className="border-t align-top">
								{row.map((cell, index) => (
									<td key={head[index]} className="px-2 py-1">
										{cell}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</details>
	);
}

/** Shows the text of the mark below the pointer. */
function Tips({
	className,
	children,
}: {
	className?: string;
	children: ReactNode;
}) {
	const box = useRef<HTMLDivElement>(null);
	const [tip, setTip] = useState<{
		text: string;
		x: number;
		y: number;
		isLeft: boolean;
	} | null>(null);
	const look = ({ target, clientX, clientY }: PointerEvent) => {
		const text =
			target instanceof Element
				? target.closest("[data-tip]")?.getAttribute("data-tip")
				: null;
		const edges = box.current?.getBoundingClientRect();
		if (!text || !edges) return setTip(null);
		const x = clientX - edges.left;
		setTip({
			text,
			x,
			y: clientY - edges.top,
			isLeft: x > edges.width / 2,
		});
	};
	return (
		<div
			ref={box}
			className={cn("relative", className)}
			onPointerMove={look}
			onPointerLeave={() => setTip(null)}
		>
			{children}
			{tip ? (
				<div
					aria-hidden
					className={cn(
						"pointer-events-none absolute z-10 w-max max-w-64 rounded-xl bg-foreground px-3 py-1.5 text-xs whitespace-pre-line text-background",
						tip.isLeft ? "-translate-x-full" : "",
					)}
					style={{ left: tip.x + (tip.isLeft ? -10 : 10), top: tip.y + 10 }}
				>
					{tip.text}
				</div>
			) : null}
		</div>
	);
}
