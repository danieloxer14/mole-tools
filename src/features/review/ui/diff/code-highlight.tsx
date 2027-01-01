import { Fragment, type ReactNode, useEffect, useMemo, useState } from "react";
import { type BundledLanguage, codeToTokens, type ThemedToken } from "shiki";
import { splitSourceLines } from "../../../../shared/diff-context";
import type { ParsedFileDiff } from "../../../../shared/diff-parse";
import { SHIKI_THEMES } from "../components/MarkdownDocument";
import type { TextRange } from "../word-diff";

interface CodeHighlightProps {
	text: string;
	language: string;
	tokens?: readonly ThemedToken[];
	tokenized?: boolean;
	changes?: readonly TextRange[];
	/** Names to mark, in the order of the line. */
	names?: readonly TextRange[];
	renderName?: (name: TextRange, code: ReactNode) => ReactNode;
}

type CodeToken = Pick<ThemedToken, "content" | "htmlStyle">;

interface CodeSegment {
	/** The range that it is in. */
	range: TextRange | undefined;
	start: number;
	pieces: (CodeToken & { start: number })[];
}

interface HighlightSource {
	source: string;
	lineNumbers: readonly number[];
}

export interface HighlightedCode {
	side: "new" | "old";
	tokensByLine: ReadonlyMap<number, readonly ThemedToken[]>;
}

function buildHighlightSources(
	file: ParsedFileDiff,
	fileContents: string | null,
	side: "new" | "old",
): HighlightSource[] {
	if (fileContents !== null) {
		const lineNumbers = splitSourceLines(fileContents).map(
			(_, index) => index + 1,
		);
		return lineNumbers.length > 0
			? [{ source: fileContents, lineNumbers }]
			: [];
	}
	return file.hunks.flatMap((hunk) => {
		const sourceLines: string[] = [];
		const lineNumbers: number[] = [];
		for (const line of hunk.lines) {
			const lineNumber = side === "new" ? line.newLine : line.oldLine;
			if (lineNumber === null) continue;
			sourceLines.push(line.text);
			lineNumbers.push(lineNumber);
		}
		return sourceLines.length > 0
			? [{ source: sourceLines.join("\n"), lineNumbers }]
			: [];
	});
}

export function useCodeHighlights(
	file: ParsedFileDiff,
	fileContents: string | null,
	language: string,
): HighlightedCode {
	const side = file.status === "deleted" ? "old" : "new";
	const sources = useMemo(
		() => buildHighlightSources(file, fileContents, side),
		[file, fileContents, side],
	);
	const [tokensByLine, setTokensByLine] = useState<
		ReadonlyMap<number, readonly ThemedToken[]>
	>(() => new Map());

	useEffect(() => {
		let active = true;
		if (sources.length === 0) {
			return () => {
				active = false;
			};
		}
		void Promise.all(
			sources.map(async (source) => {
				try {
					const result = await codeToTokens(source.source, {
						lang: (language || "text") as BundledLanguage,
						themes: SHIKI_THEMES,
						defaultColor: "dark",
					});
					return { source, tokens: result.tokens };
				} catch {
					return null;
				}
			}),
		).then((results) => {
			if (!active) return;
			const next = new Map<number, readonly ThemedToken[]>();
			for (const result of results) {
				if (!result) continue;
				for (const [index, tokens] of result.tokens.entries()) {
					const lineNumber = result.source.lineNumbers[index];
					if (lineNumber !== undefined) next.set(lineNumber, tokens);
				}
			}
			setTokensByLine(next);
		});
		return () => {
			active = false;
		};
	}, [language, sources]);

	return { side, tokensByLine };
}

export function lineHighlight(
	highlightedCode: HighlightedCode,
	side: "new" | "old",
	lineNumber: number | null,
): Pick<CodeHighlightProps, "tokens" | "tokenized"> {
	if (highlightedCode.side !== side || lineNumber === null) {
		return { tokenized: false };
	}
	return {
		tokens: highlightedCode.tokensByLine.get(lineNumber),
		tokenized: highlightedCode.tokensByLine.has(lineNumber),
	};
}

/** Splits syntax tokens at the edges of the ranges, and groups them by range. */
function codeSegments(
	tokens: readonly CodeToken[],
	ranges: readonly TextRange[],
	/** Where the tokens start in the line. */
	offset = 0,
): CodeSegment[] {
	const segments: CodeSegment[] = [];
	let index = 0;
	let start = offset;
	for (const { content, htmlStyle } of tokens) {
		const tokenStart = start;
		const tokenEnd = tokenStart + content.length;
		while (start < tokenEnd) {
			while ((ranges[index]?.end ?? Infinity) <= start) index++;
			const next = ranges[index];
			const range = next && next.start <= start ? next : undefined;
			const boundary = range ? range.end : next?.start;
			const end = Math.min(tokenEnd, boundary ?? tokenEnd);
			const piece = {
				start,
				content: content.slice(start - tokenStart, end - tokenStart),
				htmlStyle,
			};
			const segment = segments.at(-1);
			if (segment && segment.range === range) segment.pieces.push(piece);
			else segments.push({ range, start, pieces: [piece] });
			start = end;
		}
	}
	return segments;
}

const NO_RANGES: readonly TextRange[] = [];

/** The code of a line, or of a part of it, with its changed words. */
const withChanges = (
	tokens: readonly CodeToken[],
	changes: readonly TextRange[],
	offset = 0,
): ReactNode[] =>
	codeSegments(tokens, changes, offset).map((segment) => {
		const pieces = segment.pieces.map((piece) => (
			<span key={piece.start} style={piece.htmlStyle}>
				{piece.content}
			</span>
		));
		return segment.range ? (
			<span key={segment.start} className="diff-word">
				{pieces}
			</span>
		) : (
			<Fragment key={segment.start}>{pieces}</Fragment>
		);
	});

export function CodeHighlight({
	text,
	language,
	tokens,
	tokenized = false,
	changes = NO_RANGES,
	names = NO_RANGES,
	renderName = (_, code) => <span className="link-name">{code}</span>,
}: CodeHighlightProps) {
	const [lineTokens, setLineTokens] = useState<readonly CodeToken[] | null>(
		null,
	);
	useEffect(() => {
		if (tokenized) {
			setLineTokens(null);
			return;
		}
		let active = true;
		void codeToTokens(text, {
			lang: (language || "text") as BundledLanguage,
			themes: SHIKI_THEMES,
			defaultColor: "dark",
		})
			.then((result) => {
				if (!active) return;
				setLineTokens(
					result.tokens.flatMap((line, index) =>
						index === 0 ? line : [{ content: "\n" }, ...line],
					),
				);
			})
			.catch(() => {
				if (active) setLineTokens(null);
			});
		return () => {
			active = false;
		};
	}, [language, text, tokenized]);

	const highlighted = tokenized ? tokens : lineTokens;
	if (!highlighted && changes.length === 0 && names.length === 0)
		return <>{text}</>;
	const code = highlighted ?? [{ content: text }];
	// A name is one control, also when only a part of it changed.
	const content =
		names.length === 0
			? withChanges(code, changes)
			: codeSegments(code, names).map(({ range, start, pieces }) => {
					const part = withChanges(pieces, changes, start);
					return (
						<Fragment key={start}>
							{range ? renderName(range, part) : part}
						</Fragment>
					);
				});
	// The names stay the same elements when the colours come, because the pointer can be on one.
	return highlighted || names.length > 0 ? (
		<span className={highlighted ? "shiki" : undefined}>{content}</span>
	) : (
		content
	);
}
