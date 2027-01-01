import { X } from "lucide-react";
import { IconButton } from "../../components/IconButton";
import { Button } from "../../components/ui/button";

/**
 * One question after an approval. It takes no focus. In the middle it covers only code, and
 * not the files, the chat or the approval.
 */
export function ApprovalQuestion({
	onAnswer,
	onClose,
}: {
	onAnswer: (understanding: number) => void;
	onClose: () => void;
}) {
	return (
		<section
			aria-label="Question about this review"
			className="fixed bottom-4 left-1/2 z-40 w-80 -translate-x-1/2 rounded-2xl border bg-popover p-4 text-sm text-popover-foreground shadow-lg animate-in fade-in slide-in-from-bottom-4 duration-300 ease-out"
		>
			<div className="flex items-start gap-2">
				<p className="flex-1 font-medium">
					How well did you understand this PR?
				</p>
				<IconButton label="Close the question" size="icon-xs" onClick={onClose}>
					<X aria-hidden />
				</IconButton>
			</div>
			<div className="mt-3 flex justify-between gap-2">
				{[1, 2, 3, 4, 5].map((understanding) => (
					<Button
						key={understanding}
						type="button"
						variant="outline"
						size="icon"
						aria-label={`${understanding} of 5`}
						onClick={() => onAnswer(understanding)}
					>
						{understanding}
					</Button>
				))}
			</div>
			<p
				aria-hidden
				className="mt-1.5 flex justify-between text-xs text-muted-foreground"
			>
				<span>Not at all</span>
				<span>Fully</span>
			</p>
		</section>
	);
}
