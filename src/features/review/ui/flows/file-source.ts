import { useEffect, useState } from "react";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { filePath } from "../../flows/step-lines";
import { errorMessage } from "../api-json";
import { fetchFileContents } from "../file-contents";
import { useFlowsContext } from "./context";

interface FileSource {
	text: string | null;
	error: string | null;
}
const NOTHING: FileSource = { text: null, error: null };

/** The source of a file, for the lines that its diff does not have. */
export function useFileSource(file: ParsedFileDiff): FileSource {
	const { host, sources, outOfDate } = useFlowsContext();
	const { token } = host;
	const path = filePath(file);
	const side = file.status === "deleted" ? "old" : "new";
	const [source, setSource] = useState(NOTHING);
	useEffect(() => {
		// The server has only the files of the review's revision.
		if (outOfDate) return;
		let active = true;
		const known = sources.get(path);
		const request = known ?? fetchFileContents(token, path, side);
		if (!known) sources.set(path, request);
		request
			.then((text) => {
				if (active) setSource({ text, error: null });
			})
			.catch((reason: unknown) => {
				sources.delete(path);
				if (active) setSource({ text: null, error: errorMessage(reason) });
			});
		return () => {
			active = false;
		};
	}, [token, path, side, outOfDate, sources]);
	return outOfDate ? NOTHING : source;
}
