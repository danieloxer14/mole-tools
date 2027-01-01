import { Download, Ellipsis, Trash2 } from "lucide-react";
import { useState } from "react";
import { apiUrl, errorMessage, responseErrorMessage } from "../../api-json";
import { Alert } from "../../components/ui/alert";
import { Button, buttonVariants } from "../../components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../../components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { count, formatBytes } from "./format";
import { Switch } from "./parts";

/** Copies or deletes what is recorded. */
export function DataMenu({
	token,
	fileBytes,
	chosenPrs,
	onDeleted,
}: {
	token: string;
	fileBytes: number;
	chosenPrs: readonly string[] | null;
	onDeleted: () => void;
}) {
	const [open, setOpen] = useState<"export" | "chosen" | "all" | null>(null);
	const [hidesNames, setHidesNames] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [isDeleting, setDeleting] = useState(false);
	const close = () => {
		setOpen(null);
		setError(null);
	};
	const remove = async () => {
		setDeleting(true);
		try {
			const response = await fetch(apiUrl("/api/analytics/delete", token), {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ prs: open === "chosen" ? chosenPrs : null }),
			});
			if (!response.ok)
				throw new Error(
					await responseErrorMessage(response, "Nothing was deleted"),
				);
			close();
			onDeleted();
		} catch (reason) {
			setError(errorMessage(reason));
		} finally {
			setDeleting(false);
		}
	};
	const what =
		open === "chosen" && chosenPrs
			? `of ${count(chosenPrs.length, "PR")}`
			: "of all PRs";
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger
					render={
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							aria-label="Data"
						/>
					}
				>
					<Ellipsis aria-hidden />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-64">
					<DropdownMenuItem onClick={() => setOpen("export")}>
						<Download aria-hidden />
						Export a copy
					</DropdownMenuItem>
					{chosenPrs ? (
						<DropdownMenuItem
							variant="destructive"
							onClick={() => setOpen("chosen")}
						>
							<Trash2 aria-hidden />
							Delete data of {count(chosenPrs.length, "chosen PR")}
						</DropdownMenuItem>
					) : null}
					<DropdownMenuItem
						variant="destructive"
						onClick={() => setOpen("all")}
					>
						<Trash2 aria-hidden />
						Delete all data
					</DropdownMenuItem>
					<p className="px-3 py-2 text-xs text-muted-foreground">
						{formatBytes(fileBytes)} on this computer. Nothing is sent.
					</p>
				</DropdownMenuContent>
			</DropdownMenu>
			<Dialog
				open={open === "export"}
				onOpenChange={(isOpen) => !isOpen && close()}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Export a copy</DialogTitle>
						<DialogDescription>
							A SQLite file with the data of all PRs. It has no code and no text
							of messages or comments.
						</DialogDescription>
					</DialogHeader>
					<Switch
						label="Replace the names of PRs, files and layers with numbers"
						isOn={hidesNames}
						onChange={setHidesNames}
					/>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={close}>
							Cancel
						</Button>
						<a
							className={buttonVariants()}
							href={apiUrl(
								`/api/analytics/export${hidesNames ? "?names=hidden" : ""}`,
								token,
							)}
							download
							onClick={close}
						>
							Download
						</a>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<Dialog
				open={open === "chosen" || open === "all"}
				onOpenChange={(isOpen) => !isOpen && !isDeleting && close()}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Delete the analytics {what}?</DialogTitle>
						<DialogDescription>
							You cannot get it back. Your reviews, marks and comments stay. New
							events are recorded again from now on.
						</DialogDescription>
					</DialogHeader>
					{error ? <Alert variant="destructive">{error}</Alert> : null}
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							disabled={isDeleting}
							onClick={close}
						>
							Cancel
						</Button>
						<Button
							type="button"
							variant="destructive"
							disabled={isDeleting}
							onClick={() => void remove()}
						>
							{isDeleting ? "Deleting…" : "Delete"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
