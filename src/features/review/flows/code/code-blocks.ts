import ts from "typescript";
import type { CodeBlock } from "../schema";
import { gitLines } from "./git-lines";

/** Each function and loop of more than one line. */
export function blocksOf(path: string, code: string): CodeBlock[] {
	const file = ts.createSourceFile(
		path,
		gitLines(code),
		ts.ScriptTarget.ESNext,
		true,
	);
	const lineAt = (position: number) =>
		file.getLineAndCharacterOfPosition(position).line + 1;
	const blocks: CodeBlock[] = [];
	const visit = (node: ts.Node): void => {
		const kind = kindOf(node);
		const startLine = lineAt(node.getStart(file));
		const endLine = lineAt(node.getEnd());
		// A function on one line is part of the statement around it.
		if (kind && startLine < endLine)
			blocks.push({
				path,
				kind,
				startLine,
				endLine,
				runsAgain: kind === "function" && isComponentOrHook(node),
			});
		ts.forEachChild(node, visit);
	};
	visit(file);
	return blocks;
}

function kindOf(node: ts.Node): CodeBlock["kind"] | null {
	// A type of a function has no body, and its lines do not run.
	if (ts.isFunctionLike(node) && "body" in node && node.body) return "function";
	return ts.isIterationStatement(node, false) ? "loop" : null;
}

function isComponentOrHook(node: ts.Node): boolean {
	let outer = node.parent;
	// The component of `const Lamp = memo(() => …)` has its name on the outside.
	while (ts.isCallExpression(outer)) outer = outer.parent;
	const named = ts.isVariableDeclaration(outer) ? outer : node;
	const name = ts.getNameOfDeclaration(named as ts.Declaration);
	return (
		name !== undefined &&
		ts.isIdentifier(name) &&
		/^(use)?[A-Z]/.test(name.text)
	);
}
