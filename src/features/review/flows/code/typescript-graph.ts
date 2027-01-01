import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import type { CodeSpan } from "../schema";
import {
	type CodeEdge,
	type CodeGraph,
	type Definition,
	type EdgeRole,
	isTypeScriptPath,
	spanKey,
} from "./edges";
import { gitLines } from "./git-lines";
import { readLibFiles } from "./lib-files" with { type: "macro" };

/**
 * Asks the TypeScript compiler which definition each name means. It reads the
 * repo and writes nothing. It works when the repo's packages are not installed:
 * then only names from those packages have no definition.
 */
export function createTypeScriptGraph(
	repo: string,
	/** Every file of the repo. */
	paths: readonly string[],
	/** The TypeScript and JavaScript files whose links are needed. */
	changed: readonly string[],
): CodeGraph {
	// The compiler gives real paths, also when `repo` is a link.
	const root = realpathSync(repo);
	const absolute = (path: string) => join(root, path);
	const local = (path: string) => relative(root, path);
	const program = ts.createProgram({
		rootNames: withImporters(root, paths, changed).map(absolute),
		options: BASE_OPTIONS,
		host: createHost(root),
	});
	const checker = program.getTypeChecker();
	const inRepo = (file: ts.SourceFile) => isRepoFile(root, file.fileName);
	const lineOf = (file: ts.SourceFile, position: number) =>
		file.getLineAndCharacterOfPosition(position).line + 1;
	/** A name is never on two lines. */
	const spanOf = (file: ts.SourceFile, name: ts.Node): CodeSpan => {
		const start = file.getLineAndCharacterOfPosition(name.getStart(file));
		return {
			path: local(file.fileName),
			line: start.line + 1,
			startColumn: start.character,
			endColumn: start.character + name.getWidth(file),
		};
	};

	const toDefinition = (declaration: ts.Declaration): Definition | null => {
		const file = declaration.getSourceFile();
		if (!inRepo(file)) return null;
		const name = ts.getNameOfDeclaration(declaration);
		if (!name) return null;
		const whole = wholeDeclaration(declaration);
		return {
			...spanOf(file, name),
			name: name.getText(file),
			startLine: lineOf(file, whole.getStart(file)),
			endLine: lineOf(file, whole.getEnd()),
			kind: ts.isClassLike(declaration)
				? "class"
				: ts.isTypeAliasDeclaration(declaration) ||
						ts.isInterfaceDeclaration(declaration)
					? "type"
					: "value",
			isTypeMember: ts.isTypeElement(declaration),
		};
	};
	const definitionsOf = (symbol: ts.Symbol | undefined): Definition[] => {
		if (!symbol) return [];
		const target =
			symbol.flags & ts.SymbolFlags.Alias
				? checker.getAliasedSymbol(symbol)
				: symbol;
		return (target.declarations ?? []).flatMap((declaration) => {
			// `turn` from `{ turn }: Lamp` is the `turn` of the lamp.
			const member = ts.isBindingElement(declaration)
				? boundMember(declaration)
				: undefined;
			const found = member ? definitionsOf(member) : [];
			return found.length > 0 ? found : (toDefinition(declaration) ?? []);
		});
	};
	const boundMember = (element: ts.BindingElement): ts.Symbol | undefined => {
		const key = element.propertyName ?? element.name;
		return ts.isObjectBindingPattern(element.parent) && ts.isIdentifier(key)
			? checker.getTypeAtLocation(element.parent).getProperty(key.text)
			: undefined;
	};
	const symbolAt = (name: ts.Node): ts.Symbol | undefined =>
		ts.isShorthandPropertyAssignment(name.parent)
			? checker.getShorthandAssignmentValueSymbol(name.parent)
			: checker.getSymbolAtLocation(name);

	const edgesOfFile = (file: ts.SourceFile): CodeEdge[] => {
		const edges: CodeEdge[] = [];
		const visit = (node: ts.Node): void => {
			// An import repeats what the code below it uses.
			if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
			if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
				const from = spanOf(file, node);
				if (!isDeclarationName(node))
					for (const to of definitionsOf(symbolAt(node)))
						edges.push({ role: roleOf(node), from, to });
				for (const to of contractsOf(node))
					edges.push({ role: contractRole(node), from, to });
			}
			ts.forEachChild(node, visit);
		};
		visit(file);
		return edges.filter(
			({ from, to }) => from.path !== to.path || from.line !== to.line,
		);
	};
	/** The members of a type that this name provides, or takes out of a value. */
	const contractsOf = (name: ts.Node): Definition[] => {
		const member = name.parent;
		const key = name.getText();
		if (ts.isBindingElement(member))
			return (member.propertyName ?? member.name) === name
				? definitionsOf(boundMember(member))
				: [];
		if (ts.isJsxAttribute(member) && member.name === name)
			return definitionsOf(
				checker.getContextualType(member.parent)?.getProperty(key),
			);
		if (ts.getNameOfDeclaration(member as ts.Declaration) !== name) return [];
		if (ts.isObjectLiteralElementLike(member)) {
			const literal = member.parent;
			if (!ts.isObjectLiteralExpression(literal)) return [];
			return definitionsOf(
				checker.getContextualType(literal)?.getProperty(key),
			);
		}
		if (ts.isClassElement(member) && ts.isClassLike(member.parent))
			return (member.parent.heritageClauses ?? []).flatMap((clause) =>
				clause.types.flatMap((type) =>
					definitionsOf(checker.getTypeAtLocation(type).getProperty(key)),
				),
			);
		return [];
	};

	const files = program.getSourceFiles().filter(inRepo);
	const byPath = new Map(files.map((file) => [local(file.fileName), file]));
	const known = new Map<string, CodeEdge[]>();
	const allEdges = (path: string): CodeEdge[] => {
		const saved = known.get(path);
		if (saved) return saved;
		const file = byPath.get(path);
		const edges = file ? edgesOfFile(file) : [];
		known.set(path, edges);
		return edges;
	};
	let byTarget: Map<string, CodeEdge[]> | undefined;
	const edgesTo = (definitions: readonly Definition[]): CodeEdge[] => {
		byTarget ??= Map.groupBy([...byPath.keys()].flatMap(allEdges), ({ to }) =>
			spanKey(to),
		);
		const keys = new Set(definitions.map(spanKey));
		return [...keys].flatMap((key) => byTarget?.get(key) ?? []);
	};

	return {
		edgesFrom: allEdges,
		edgesTo,
		implementationsOf(definition) {
			return edgesTo([definition]).flatMap(({ from }) => {
				const file = byPath.get(from.path);
				const found = file && memberAt(file, from);
				const type = found?.name && checker.getTypeAtLocation(found.name);
				// Data goes everywhere. Only a function has code to show.
				if (!found || !type?.getCallSignatures().length) return [];
				// `{ turn }` provides the `turn` that is in scope.
				if (ts.isShorthandPropertyAssignment(found))
					return definitionsOf(
						checker.getShorthandAssignmentValueSymbol(found),
					);
				// `{ turn: turnLamp }` provides `turnLamp`, unless a package has it.
				const value =
					ts.isPropertyAssignment(found) && ts.isIdentifier(found.initializer)
						? definitionsOf(symbolAt(found.initializer))
						: [];
				return value.length > 0 ? value : (toDefinition(found) ?? []);
			});
		},
		definitionsIn(path) {
			const file = byPath.get(path);
			const found: Definition[] = [];
			const visit = (node: ts.Node): void => {
				if (ts.isImportDeclaration(node)) return;
				if (
					(ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) &&
					isDeclarationName(node)
				) {
					const definition = toDefinition(node.parent as ts.Declaration);
					if (definition) found.push(definition);
				}
				ts.forEachChild(node, visit);
			};
			if (file) visit(file);
			return found;
		},
	};
}

/**
 * The changed files, and the files that can import them. The compiler adds what
 * these files import. The full repo needs several times more memory.
 */
function withImporters(
	root: string,
	paths: readonly string[],
	changed: readonly string[],
): string[] {
	const own = new Set(changed);
	const names = changed.map((path) =>
		basename(path.replace(/\.[^.]+$/, "").replace(/\/index$/, "")),
	);
	if (names.length === 0) return [];
	const mentions = new RegExp(
		`["'/](?:${names.map((name) => name.replace(/[^\w-]/g, "\\$&")).join("|")})(?:\\.\\w+)?["']`,
	);
	const importers = paths.filter(
		(path) =>
			isTypeScriptPath(path) &&
			!own.has(path) &&
			isReadableCode(join(root, path)) &&
			mentions.test(readFileSync(join(root, path), "utf8")),
	);
	return [...changed, ...importers];
}

/** Git also lists links to missing files, and folders of other repos. */
export function isReadableCode(file: string): boolean {
	const stats = statSync(file, { throwIfNoEntry: false });
	return stats?.isFile() === true && stats.size <= MAX_FILE_BYTES;
}

function isRepoFile(root: string, file: string): boolean {
	return (
		file.startsWith(`${root}/`) &&
		!file.slice(root.length).includes("/node_modules/")
	);
}

const LIB_FILES: Record<string, string> = readLibFiles();
const LIB_FOLDER = "/mole-tools-typescript-lib";
/** A larger file in the repo is generated. It uses memory and has no reader. */
const MAX_FILE_BYTES = 400_000;

const BASE_OPTIONS: ts.CompilerOptions = {
	target: ts.ScriptTarget.ESNext,
	module: ts.ModuleKind.ESNext,
	moduleResolution: ts.ModuleResolutionKind.Bundler,
	jsx: ts.JsxEmit.Preserve,
	allowJs: true,
	allowImportingTsExtensions: true,
	noEmit: true,
	skipLibCheck: true,
	strict: true,
	types: [],
	lib: ["lib.esnext.d.ts"],
	// Else the compiler looks for packages that replace these types.
	libReplacement: false,
};

/** One program for the whole repo. Each file uses the path aliases near it. */
function createHost(root: string): ts.CompilerHost {
	const host = ts.createCompilerHost(BASE_OPTIONS);
	const readFile = host.readFile;
	host.readFile = (name) => {
		const text = readFile(name);
		return text === undefined ? undefined : gitLines(text);
	};
	const readFromDisk = host.getSourceFile;
	host.getDefaultLibLocation = () => LIB_FOLDER;
	host.getSourceFile = (name, version, ...rest) => {
		if (dirname(name) === LIB_FOLDER)
			return ts.createSourceFile(
				name,
				LIB_FILES[basename(name)] ?? "",
				version,
			);
		// The types of all packages in a repo can need gigabytes.
		return isRepoFile(root, name) && isReadableCode(name)
			? readFromDisk(name, version, ...rest)
			: undefined;
	};
	const optionsByFolder = new Map<string, ts.CompilerOptions[]>();
	const optionsFor = (folder: string): ts.CompilerOptions[] => {
		const saved = optionsByFolder.get(folder);
		if (saved) return saved;
		const own = readdirSync(folder)
			.filter((name) => /^[jt]sconfig.*\.json$/.test(name))
			.sort((a, b) => a.length - b.length)
			.map((name) => join(folder, name))
			.filter(isReadableCode)
			.map(readAliases)
			.filter((options) => options !== null);
		const all =
			folder === root ? own : [...own, ...optionsFor(dirname(folder))];
		optionsByFolder.set(folder, all);
		return all;
	};
	host.resolveModuleNameLiterals = (literals, containingFile) =>
		literals.map(({ text }) => {
			for (const options of [
				...optionsFor(dirname(containingFile)),
				BASE_OPTIONS,
			]) {
				const found = ts.resolveModuleName(text, containingFile, options, host);
				if (found.resolvedModule) return found;
			}
			return { resolvedModule: undefined };
		});
	return host;
}

/** Reads only the aliases, so a config that extends a missing package is fine. */
function readAliases(path: string): ts.CompilerOptions | null {
	const { config } = ts.parseConfigFileTextToJson(
		path,
		readFileSync(path, "utf8"),
	);
	const { baseUrl, paths } = config?.compilerOptions ?? {};
	if (!baseUrl && !paths) return null;
	const folder = resolve(dirname(path), baseUrl ?? ".");
	return { ...BASE_OPTIONS, baseUrl: folder, ...(paths ? { paths } : {}) };
}

/** An object or class that provides a function implements the contract. */
function contractRole(name: ts.Node): EdgeRole {
	const member = name.parent;
	if (ts.isClassElement(member) && ts.isClassLike(member.parent))
		return "implements";
	if (ts.isMethodDeclaration(member)) return "implements";
	return ts.isPropertyAssignment(member) &&
		(ts.isArrowFunction(member.initializer) ||
			ts.isFunctionExpression(member.initializer))
		? "implements"
		: "uses";
}

function isDeclarationName(name: ts.Node): boolean {
	const { parent } = name;
	if (ts.isShorthandPropertyAssignment(parent)) return false;
	if (ts.isBindingElement(parent)) return true;
	// These have a name too, but they name code that is declared somewhere else.
	if (
		ts.isPropertyAccessExpression(parent) ||
		ts.isElementAccessExpression(parent) ||
		ts.isMetaProperty(parent) ||
		ts.isBinaryExpression(parent) ||
		ts.isCallExpression(parent) ||
		ts.isExportAssignment(parent)
	)
		return false;
	return ts.getNameOfDeclaration(parent as ts.Declaration) === name;
}

function wholeDeclaration(declaration: ts.Declaration): ts.Node {
	if (
		ts.isVariableDeclaration(declaration) &&
		ts.isVariableDeclarationList(declaration.parent) &&
		declaration.parent.declarations.length === 1
	)
		return declaration.parent;
	return declaration;
}

function roleOf(name: ts.Node): EdgeRole {
	let node = name;
	while (
		(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
		ts.isNonNullExpression(node.parent) ||
		ts.isParenthesizedExpression(node.parent)
	)
		node = node.parent;
	const { parent } = node;
	if (
		((ts.isCallExpression(parent) || ts.isNewExpression(parent)) &&
			parent.expression === node) ||
		((ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent)) &&
			parent.tagName === node) ||
		(ts.isTaggedTemplateExpression(parent) && parent.tag === node)
	)
		return "calls";
	return "uses";
}

/** The member of an object or class whose name is at this place. */
function memberAt(
	file: ts.SourceFile,
	{ line, startColumn }: CodeSpan,
): ts.ObjectLiteralElementLike | ts.ClassElement | undefined {
	const position = file.getPositionOfLineAndCharacter(line - 1, startColumn);
	const find = (
		node: ts.Node,
	): ts.ObjectLiteralElementLike | ts.ClassElement | undefined => {
		if (position < node.pos || position >= node.end) return undefined;
		if (
			(ts.isObjectLiteralElementLike(node) || ts.isClassElement(node)) &&
			node.name?.getStart(file) === position
		)
			return node;
		return ts.forEachChild(node, find);
	};
	return find(file);
}
