import { cn } from "cn";
import { type ReactNode, useMemo } from "react";
import type {
	DiffHunk,
	DiffLine,
	ParsedFileDiff,
} from "../../../../shared/diff-parse";
import type { CodeSpan } from "../../flows/schema";
import { filePath } from "../../flows/step-lines";
import {
	CodeHighlight,
	lineHighlight,
	useCodeHighlights,
} from "../diff/code-highlight";
import { lineLabel } from "../diff/diff-rows";

/**
 * Lines of a linked step, as the diff shows them. No line wraps. The names in `ends` are
 * marked, because the link ends there.
 */
export function CodeLines({
	file,
	part,
	lines = part.lines,
	ends,
	indent = 0,
	withNumbers = false,
	header,
	start,
}: {
	file: ParsedFileDiff;
	/** The lines around, for the colours. */
	part: DiffHunk;
	lines?: readonly DiffLine[];
	ends: readonly CodeSpan[];
	/** How many characters at the start of each line do not show. */
	indent?: number;
	withNumbers?: boolean;
	header?: ReactNode;
	/** The index of the line to bring into sight. */
	start?: number;
}) {
	const path = filePath(file);
	const language = path.split(".").pop() ?? "text";
	const source = useMemo(() => ({ ...file, hunks: [part] }), [file, part]);
	const highlighted = useCodeHighlights(source, null, language);
	return (
		<table className="diff-table diff-preview">
			<tbody>
				{header ? (
					<tr className="hunk-header">
						<td colSpan={2}>{header}</td>
					</tr>
				) : null}
				{lines.map((line, index) => {
					const { kind, oldLine, newLine, text } = line;
					const names = namesOn(ends, path, newLine, indent);
					const { tokens, tokenized } = lineHighlight(
						highlighted,
						newLine === null ? "old" : "new",
						newLine ?? oldLine,
					);
					return (
						<tr
							key={lineLabel(line)}
							data-start={index === start || undefined}
							className={cn(
								`diff-line diff-line-${kind}`,
								names.length > 0 && "link-line",
							)}
						>
							{withNumbers ? (
								<td className="line-number">{newLine ?? oldLine}</td>
							) : null}
							<td className="line-text">
								<span className="line-prefix">
									{kind === "add" ? "+" : kind === "del" ? "−" : " "}
								</span>
								<CodeHighlight
									text={text.slice(indent)}
									language={language}
									tokens={tokens && withoutStart(tokens, indent)}
									tokenized={tokenized}
									names={names}
								/>
							</td>
						</tr>
					);
				})}
			</tbody>
		</table>
	);
}

/** Two links can end at one name. */
function namesOn(
	ends: readonly CodeSpan[],
	path: string,
	line: number | null,
	indent: number,
) {
	const here = ends.filter((end) => end.path === path && end.line === line);
	return [...Map.groupBy(here, ({ startColumn }) => startColumn)]
		.map(([start, [end]]) => ({
			start: start - indent,
			end: (end?.endColumn ?? start) - indent,
		}))
		.sort((a, b) => a.start - b.start);
}

function withoutStart<T extends { content: string }>(
	tokens: readonly T[],
	count: number,
): T[] {
	let left = count;
	return tokens.flatMap((token) => {
		const cut = Math.min(left, token.content.length);
		left -= cut;
		return cut === token.content.length && cut > 0
			? []
			: [{ ...token, content: token.content.slice(cut) }];
	});
}
