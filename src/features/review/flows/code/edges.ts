import type { CodeSpan } from "../schema";

/** What the compiler says about the code, before it is mapped to steps. */

/** One named piece of code: a function, a type, a constant, a member. The span is its name. */
export interface Definition extends CodeSpan {
	name: string;
	startLine: number;
	endLine: number;
	/** A type and a class have members, and each member is its own definition. */
	kind: "type" | "class" | "value";
	/** A member of an interface or an object type. Other code implements it. */
	isTypeMember: boolean;
}
export type EdgeRole = "calls" | "uses" | "implements";
/** One place in the code that names a definition. */
export interface CodeEdge {
	role: EdgeRole;
	from: CodeSpan;
	to: Definition;
}

export interface CodeGraph {
	/** Every edge that starts in `path`. */
	edgesFrom(path: string): CodeEdge[];
	/** Every edge in the repo that ends at one of these definitions. */
	edgesTo(definitions: readonly Definition[]): CodeEdge[];
	/** The code that provides a member of a type, such as an object's method. */
	implementationsOf(definition: Definition): Definition[];
	/** Everything that `path` declares. */
	definitionsIn(path: string): Definition[];
}

/** Two names never start at the same place. */
export function spanKey({ path, line, startColumn }: CodeSpan): string {
	return `${path}\0${line}\0${startColumn}`;
}

/** The parent process asks this too, so it is not in a file that loads the compiler. */
export function isTypeScriptPath(path: string): boolean {
	return /\.[cm]?[jt]sx?$/.test(path) && !path.endsWith(".d.ts");
}
