import { Fragment, useEffect, useMemo, useState } from "react";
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
}

type CodeToken = Pick<ThemedToken, "content" | "htmlStyle">;

interface CodeSegment {
	changed: boolean;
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

/** Split syntax tokens at changed-range edges, grouped into changed/unchanged runs. */
function codeSegments(
	tokens: readonly CodeToken[],
	changes: readonly TextRange[],
): CodeSegment[] {
	const segments: CodeSegment[] = [];
	let changeIndex = 0;
	let start = 0;
	for (const { content, htmlStyle } of tokens) {
		const tokenStart = start;
		const tokenEnd = tokenStart + content.length;
		while (start < tokenEnd) {
			let change = changes[changeIndex];
			if (change && change.end <= start) change = changes[++changeIndex];
			const changed = change !== undefined && change.start <= start;
			const boundary = changed ? change?.end : change?.start;
			const end = Math.min(tokenEnd, boundary ?? tokenEnd);
			const piece = {
				start,
				content: content.slice(start - tokenStart, end - tokenStart),
				htmlStyle,
			};
			const segment = segments.at(-1);
			if (segment?.changed === changed) segment.pieces.push(piece);
			else segments.push({ changed, start, pieces: [piece] });
			start = end;
		}
	}
	return segments;
}

const NO_CHANGES: readonly TextRange[] = [];

export function CodeHighlight({
	text,
	language,
	tokens,
	tokenized = false,
	changes = NO_CHANGES,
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
	if (!highlighted && changes.length === 0) return <>{text}</>;
	const content = codeSegments(highlighted ?? [{ content: text }], changes).map(
		(segment) => {
			const pieces = segment.pieces.map((piece) => (
				<span key={piece.start} style={piece.htmlStyle}>
					{piece.content}
				</span>
			));
			return segment.changed ? (
				<span key={segment.start} className="diff-word">
					{pieces}
				</span>
			) : (
				<Fragment key={segment.start}>{pieces}</Fragment>
			);
		},
	);
	return highlighted ? <span className="shiki">{content}</span> : content;
}
