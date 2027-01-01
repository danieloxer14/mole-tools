import { cn } from "cn";
import { type RefObject, useRef, useState } from "react";
import { Alert } from "../../components/ui/alert";
import { Dialog, DialogContent, DialogTitle } from "../../components/ui/dialog";
import { Spinner } from "../../components/ui/spinner";
import { ComparisonPart } from "./ComparisonPart";
import { DataMenu } from "./DataMenu";
import { Filters } from "./Filters";
import { filterOf, loadChosen, saveChosen } from "./filter";
import { GeneralPart } from "./GeneralPart";
import { OnePr } from "./OnePr";
import { useDashboard } from "./use-dashboard";

/** All reviews of this computer, over the full screen. The review stays behind it. */
export function Dashboard({
	token,
	isOpen,
	onClose,
}: {
	token: string;
	isOpen: boolean;
	onClose: () => void;
}) {
	const page = useRef<HTMLDivElement>(null);
	return (
		<Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
			<DialogContent
				initialFocus={page}
				className="inset-0 flex h-dvh w-screen max-w-none translate-0 flex-col gap-0 overflow-hidden rounded-none bg-background p-0 text-foreground sm:max-w-none"
			>
				<Page token={token} scrollRef={page} />
			</DialogContent>
		</Dialog>
	);
}

function Page({
	token,
	scrollRef,
}: {
	token: string;
	scrollRef: RefObject<HTMLDivElement | null>;
}) {
	const [chosen, setChosen] = useState(() => loadChosen(sessionStorage));
	const [openedAt] = useState(() => new Date());
	const [version, setVersion] = useState(0);
	const { answer, error, isLoading } = useDashboard(
		token,
		filterOf(chosen, openedAt),
		version,
	);
	const isOne = chosen.prs?.length === 1;
	return (
		<>
			<header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card min-h-16 py-2 pr-16 pl-4">
				<DialogTitle className="text-lg font-semibold tracking-tight">
					Review analytics
				</DialogTitle>
				<Filters
					chosen={chosen}
					prs={answer?.prs ?? []}
					currentPr={answer?.currentPr ?? null}
					onChange={(change) => {
						const next = { ...chosen, ...change };
						saveChosen(sessionStorage, next);
						setChosen(next);
					}}
				/>
				{isLoading ? <Spinner aria-label="Loading" /> : null}
				<div className="ml-auto">
					<DataMenu
						token={token}
						fileBytes={answer?.fileBytes ?? 0}
						chosenPrs={chosen.prs}
						onDeleted={() => setVersion((current) => current + 1)}
					/>
				</div>
			</header>
			{/* A scroll area needs the keyboard. */}
			<div
				// biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls with the arrow keys.
				tabIndex={0}
				ref={scrollRef}
				data-analytics-page=""
				className="min-h-0 flex-1 overflow-y-auto outline-none"
			>
				<div
					className={cn(
						"mx-auto flex max-w-[110rem] flex-col gap-8 p-4 transition-opacity",
						isLoading && answer && "opacity-60",
					)}
				>
					{error ? (
						<Alert variant="destructive">
							The data could not be read: {error}
						</Alert>
					) : null}
					{answer && !answer.isRecording ? (
						<Alert variant="destructive">
							mole-tools cannot write its analytics file, so this review is not
							recorded.
						</Alert>
					) : null}
					{answer ? (
						<>
							<section
								aria-labelledby="analytics-general"
								className="flex flex-col gap-3"
							>
								<Heading
									id="analytics-general"
									title="All reviews"
									text="What happened in this range. Done: you marked it as Viewed. Opened: its code was on the screen."
								/>
								<GeneralPart general={answer.general} />
							</section>
							<section
								aria-labelledby="analytics-comparison"
								className="flex flex-col gap-3"
							>
								<Heading
									id="analytics-comparison"
									title={isOne ? "One PR" : "Layers / Files beside Flows"}
									text={
										isOne
											? "Its full history until the first approval, when its review ended in this range."
											: "PRs whose review ended in this range, with their full history until the first approval. Without an approval, a review ends with the last thing that you did."
									}
								/>
								{isOne ? (
									<OnePr review={answer.reviews[0]} peers={answer.peers} />
								) : (
									<ComparisonPart reviews={answer.reviews} />
								)}
							</section>
						</>
					) : error ? null : (
						<p className="flex items-center gap-2 py-16 text-sm text-muted-foreground">
							<Spinner /> Reading the events…
						</p>
					)}
				</div>
			</div>
		</>
	);
}

function Heading({
	id,
	title,
	text,
}: {
	id: string;
	title: string;
	text: string;
}) {
	return (
		<div className="flex flex-wrap items-baseline gap-x-3">
			<h2 id={id} className="text-base font-semibold">
				{title}
			</h2>
			<p className="text-sm text-muted-foreground">{text}</p>
		</div>
	);
}
