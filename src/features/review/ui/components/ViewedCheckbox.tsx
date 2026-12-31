import { type ComponentProps, useId } from "react";
import { Checkbox } from "./ui/checkbox";

/** The viewed mark of a file or a step. */
export function ViewedCheckbox({
	viewed,
	onViewedChange,
	name = "Viewed",
	...label
}: Omit<ComponentProps<"label">, "children" | "className" | "htmlFor"> & {
	viewed: boolean;
	onViewedChange?: (viewed: boolean) => void;
	/** For a screen reader, when there are more of them. */
	name?: string;
}) {
	const id = useId();
	return (
		<label
			{...label}
			className="flex shrink-0 items-center gap-2 text-xs whitespace-nowrap text-muted-foreground"
			htmlFor={id}
		>
			<Checkbox
				id={id}
				aria-label={name}
				checked={viewed}
				onCheckedChange={(checked) => onViewedChange?.(checked === true)}
			/>
			<span>Viewed</span>
		</label>
	);
}
