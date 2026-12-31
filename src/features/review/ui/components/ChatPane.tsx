import {
	Bot,
	Check,
	ChevronDown,
	CircleCheck,
	Eraser,
	Loader2,
	PanelRight,
	PanelRightClose,
	PictureInPicture2,
	Plus,
	SendHorizontal,
	Square,
	TriangleAlert,
	Wrench,
	X,
} from "lucide-react";
import {
	type FormEvent,
	type KeyboardEvent,
	type MouseEvent as ReactMouseEvent,
	type Ref,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
} from "react";
import type { PromptAgentName } from "../../../../adapters/prompts/frontmatter";
import { renderMarkdownHtml } from "../../../../shared/markdown";
import {
	collapseSkillText,
	findSkillTokens,
	type SkillRef,
	type SkillSummary,
	type SkillToken,
} from "../../../../shared/skills";
import {
	type ChatTag,
	isDescriptionChatTag,
	isFileChatTag,
	isMarkdownChatTag,
	isOnePagerChatTag,
} from "../../chat-tags";
import type { ChatEntryWithOptimistic } from "../../store";
import { composerEnterAction } from "./composer-keydown";
import { IconButton } from "./IconButton";
import { SkillTextarea } from "./SkillTextarea";
import {
	isTranscriptAtBottom,
	scrollTranscriptToBottom,
} from "./transcript-scroll";
import { Alert } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Kbd } from "./ui/kbd";

export interface ChatToolActivity {
	id: number;
	name: string;
	phase: "start" | "end";
}

export type ChatOutcome = "finished" | "failed";

export interface ChatSummary {
	id: string;
	title: string;
	createdAt: string;
	busy: boolean;
	/** How the last turn ended, until the reviewer sees this chat. */
	unread?: ChatOutcome;
	agent: PromptAgentName | null;
	model: string | null;
}

export interface ChatPaneProps {
	worktreePath: string;
	transcript: readonly ChatEntryWithOptimistic[];
	tags: readonly ChatTag[];
	streamingSegments: readonly string[];
	tools: readonly ChatToolActivity[];
	error: string | null;
	sending: boolean;
	stopping: boolean;
	/** True when either a local stream or a server-side turn is running. */
	busy?: boolean;
	chats: readonly ChatSummary[];
	activeChatId: string | null;
	onSelectChat: (chatId: string) => void;
	onNewChat: () => void;
	onOpenSkillsSettings?: () => void;
	creatingChat?: boolean;
	draft: string;
	onDraftChange: (value: string) => void;
	onSend: (message: string) => boolean | undefined;
	onStop: () => void;
	onRemoveTag: (tag: ChatTag) => void;
	onClearTags?: () => void;
	onOpenFileRef?: (path: string) => void;
	skills?: readonly SkillSummary[];
	composerRef?: Ref<HTMLTextAreaElement>;
	panel?: {
		floating: boolean;
		onToggleFloating: () => void;
		onCollapse: () => void;
	};
}

function tagLabel(tag: ChatTag): string {
	if (isDescriptionChatTag(tag))
		return tag.startLine === undefined
			? "MR description (whole)"
			: `MR description:${tag.startLine}-${tag.endLine}`;
	if (isOnePagerChatTag(tag))
		return tag.startLine === undefined
			? "One pager (whole)"
			: `One pager:${tag.startLine}-${tag.endLine}`;
	if (isFileChatTag(tag)) return `${tag.path} (whole file)`;
	return isMarkdownChatTag(tag)
		? `${tag.path}:${tag.startLine}-${tag.endLine}`
		: `${tag.path}:${tag.side}:${tag.startLine}-${tag.endLine}`;
}

function tagKey(tag: ChatTag): string {
	if (isDescriptionChatTag(tag))
		return tag.startLine === undefined
			? "description-whole"
			: `description-${tag.startLine}-${tag.endLine}`;
	if (isOnePagerChatTag(tag))
		return tag.startLine === undefined
			? "one-pager-whole"
			: `one-pager-${tag.startLine}-${tag.endLine}`;
	if (isFileChatTag(tag)) return `${tag.path}-file`;
	return isMarkdownChatTag(tag)
		? `${tag.path}-markdown-${tag.startLine}-${tag.endLine}`
		: `${tag.path}-${tag.side}-${tag.startLine}-${tag.endLine}-${tag.hunk}`;
}

// Line ranges sometimes come back with a typographic dash (en/em dash)
// instead of a hyphen-minus, so accept the common Unicode dash variants too.
// Path segments may include bracketed dynamic route segments, e.g. Next.js's
// `app/api/[product]/route.ts`.
const FILE_REF_PATTERN =
	/(?:[\w.[\]-]+\/)*[\w][\w.-]*\.[A-Za-z]{1,10}:\d+(?:[-\u2010-\u2015]\d+)?/g;
const FILE_REF_SUFFIX_PATTERN =
	/^(.*\.[A-Za-z]{1,10}):\d+(?:[-\u2010-\u2015]\d+)?$/;
const FILE_REF_PATH_PATTERN = /^(?:[\w.[\]-]+\/)*[\w][\w.-]*\.[A-Za-z]{1,10}$/;

export function resolveMarkdownFileHref(
	href: string,
	worktreePath: string,
	pageUrl: string,
): string | null {
	try {
		const isRelative =
			!/^[a-z][a-z\d+.-]*:/i.test(href) && !href.startsWith("/");
		let candidate: string;

		if (isRelative) {
			if (href.includes("?") || href.includes("#")) return null;
			candidate = decodeURIComponent(href).replace(/^(?:\.\/)+/, "");
			if (!candidate) return null;
		} else {
			const rawPath = href.startsWith("/")
				? (href.split(/[?#]/, 1)[0] ?? "")
				: (href.match(/^https?:\/\/[^/?#]*(\/[^?#]*)?/i)?.[1] ?? "/");
			const rawDecoded = decodeURIComponent(rawPath);
			if (
				rawPath
					.split("/")
					.some((segment) => segment === "." || segment === "..") ||
				rawDecoded
					.split("/")
					.some((segment) => segment === "." || segment === "..")
			) {
				return null;
			}
			const url = new URL(href, pageUrl);
			if (
				(url.protocol !== "http:" && url.protocol !== "https:") ||
				(url.hostname !== "127.0.0.1" && url.hostname !== "localhost")
			) {
				return null;
			}
			candidate = decodeURIComponent(url.pathname);
			if (
				candidate
					.split("/")
					.some((segment) => segment === "." || segment === "..")
			)
				return null;
		}

		if (
			candidate
				.split("/")
				.some((segment) => segment === "." || segment === "..")
		)
			return null;
		const match = FILE_REF_SUFFIX_PATTERN.exec(candidate);
		const filePath = match?.[1];
		const grammarPath = isRelative ? filePath : filePath?.replace(/^\/+/, "");
		if (!filePath || !grammarPath || !FILE_REF_PATH_PATTERN.test(grammarPath))
			return null;
		candidate = filePath;
		if (isRelative) return candidate;

		const root = worktreePath.replace(/\/+$/, "");
		if (!root || !candidate.startsWith(`${root}/`)) return null;
		return candidate.slice(root.length + 1) || null;
	} catch {
		return null;
	}
}

/**
 * Wraps file:line references inside rendered inline `<code>` spans with a
 * clickable button, entirely at the HTML-string level. `<pre>` (fenced code)
 * blocks are protected first so their contents are never touched. Building
 * this into the string at render time (rather than walking the live DOM in a
 * post-mount effect) means the buttons exist as soon as React commits the
 * markup — no dependency on a passive effect actually running.
 */
function linkifyFileReferencesInHtml(html: string): string {
	const preBlocks: string[] = [];
	const protectedHtml = html.replace(/<pre[\s\S]*?<\/pre>/g, (block) => {
		preBlocks.push(block);
		return `@@FILE_REF_PRE_BLOCK_${preBlocks.length - 1}@@`;
	});
	const linkified = protectedHtml.replace(
		/<code>([^<]*)<\/code>/g,
		(whole, inner: string) => {
			let matched = false;
			FILE_REF_PATTERN.lastIndex = 0;
			const rewritten = inner.replace(FILE_REF_PATTERN, (full: string) => {
				matched = true;
				const path = full
					.slice(0, full.lastIndexOf(":"))
					.replaceAll('"', "&quot;");
				return `<a href="#" class="file-ref-link" data-file-path="${path}">${full}</a>`;
			});
			return matched ? `<code>${rewritten}</code>` : whole;
		},
	);
	return linkified.replace(
		/@@FILE_REF_PRE_BLOCK_(\d+)@@/g,
		(_placeholder, index: string) => preBlocks[Number(index)] ?? "",
	);
}

const EMPTY_SKILLS: readonly SkillSummary[] = [];

const EMPTY_SKILL_NAMES: ReadonlySet<string> = new Set();

function ChatMessageBody({
	text,
	sourceText,
	skillInvocations,
	onOpenFileRef,
	skillRefs,
	skillNames,
	worktreePath,
	optimistic = false,
}: {
	text: string;
	worktreePath: string;
	sourceText?: string;
	skillInvocations?: readonly SkillToken[];
	onOpenFileRef?: (path: string) => void;
	skillRefs?: readonly SkillRef[];
	skillNames?: ReadonlySet<string>;
	optimistic?: boolean;
}) {
	const parsed = useMemo(() => {
		let displayText = text;
		let tokens: SkillToken[] = [];
		if (sourceText !== undefined) {
			displayText = sourceText;
			tokens = [...(skillInvocations ?? [])];
		} else if (optimistic) {
			// Current catalog tags belong only to the transient optimistic row.
			tokens = findSkillTokens(displayText, skillNames ?? EMPTY_SKILL_NAMES);
		} else if (skillRefs?.length) {
			// Legacy entries lack positions; saved refs are their only skill source.
			displayText = collapseSkillText(displayText, skillRefs);
			tokens = findSkillTokens(
				displayText,
				new Set(skillRefs.map((skill) => skill.name)),
			);
		}

		try {
			if (tokens.length === 0) {
				return {
					error: null,
					html: linkifyFileReferencesInHtml(renderMarkdownHtml(displayText)),
					fallbackText: displayText,
				};
			}

			let withSentinels = displayText;
			for (let index = tokens.length - 1; index >= 0; index -= 1) {
				const token = tokens[index];
				if (!token) continue;
				const before = withSentinels.slice(0, token.start);
				const after = withSentinels.slice(token.end);
				withSentinels = `${before}@@SKILL_TAG_${index}@@${after}`;
			}

			let html = linkifyFileReferencesInHtml(renderMarkdownHtml(withSentinels));
			for (const [index, token] of tokens.entries()) {
				html = html.replaceAll(
					`@@SKILL_TAG_${index}@@`,
					`<span class="skill-tag" data-skill-name="${token.name}">/${token.name}</span>`,
				);
			}
			return { error: null, html, fallbackText: displayText };
		} catch (reason: unknown) {
			return {
				error: reason instanceof Error ? reason.message : String(reason),
				html: null,
				fallbackText: displayText,
			};
		}
	}, [text, sourceText, skillInvocations, skillRefs, skillNames, optimistic]);

	const handleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement;
		const link = target.closest<HTMLAnchorElement>("a");
		if (!link) return;
		const dataPath = link.getAttribute("data-file-path");
		const href = link.getAttribute("href");
		const path =
			dataPath ??
			(href
				? resolveMarkdownFileHref(href, worktreePath, window.location.href)
				: null);
		if (!path) return;
		event.preventDefault();
		onOpenFileRef?.(path);
	};

	if (parsed.error || parsed.html === null) {
		return (
			<p className="min-w-0 max-w-full [overflow-wrap:anywhere]">
				{parsed.fallbackText}
			</p>
		);
	}
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: delegates clicks for agent-generated file-ref links embedded in sanitized markdown; the links are the actual interactive targets.
		// biome-ignore lint/a11y/useKeyWithClickEvents: delegated target is a real <a>, which already carries native keyboard activation.
		<div
			className="rendered-markdown min-w-0 max-w-full [overflow-wrap:anywhere]"
			onClick={handleClick}
			// biome-ignore lint/security/noDangerouslySetInnerHtml: Markdown output is sanitized with DOMPurify.
			dangerouslySetInnerHTML={{ __html: parsed.html }}
		/>
	);
}

function roleLabel(role: string): string {
	if (role === "user") return "You";
	if (role === "assistant") return "Assistant";
	return role;
}
export function chatLabel(
	chat: Pick<ChatSummary, "title">,
	index: number,
): string {
	return chat.title || `New chat ${index + 1}`;
}

function ChatOutcomeIcon({ outcome }: { outcome: ChatOutcome }) {
	return outcome === "failed" ? (
		<TriangleAlert
			className="size-4 text-destructive"
			role="img"
			aria-label="Turn failed"
		/>
	) : (
		<CircleCheck
			className="size-4 text-success"
			role="img"
			aria-label="New answer"
		/>
	);
}

export function ChatPane({
	worktreePath,
	transcript,
	tags,
	streamingSegments = [],
	tools = [],
	error,
	sending,
	stopping,
	busy = false,
	chats,
	activeChatId,
	onSelectChat,
	onNewChat,
	onOpenSkillsSettings,
	creatingChat = false,
	draft,
	onDraftChange,
	onSend,
	onStop,
	onRemoveTag,
	onClearTags,
	onOpenFileRef,
	skills = EMPTY_SKILLS,
	composerRef,
	panel,
}: ChatPaneProps) {
	const currentSkillNames = useMemo(() => {
		const names = new Set<string>();
		for (const skill of skills) names.add(skill.name);
		return names;
	}, [skills]);

	const transcriptElement = useRef<HTMLDivElement | null>(null);
	const followTranscript = useRef(true);
	const previousActiveChatId = useRef(activeChatId);
	const streamingKeySequence = useRef(0);
	const streamingKeys = useRef<string[]>([]);
	while (streamingKeys.current.length < streamingSegments.length) {
		streamingKeys.current.push(`streaming-${++streamingKeySequence.current}`);
	}
	if (streamingKeys.current.length > streamingSegments.length)
		streamingKeys.current.length = streamingSegments.length;

	const activeChatIndex = chats.findIndex((chat) => chat.id === activeChatId);
	const activeChat = activeChatIndex >= 0 ? chats[activeChatIndex] : null;
	const activeLabel = activeChat
		? chatLabel(activeChat, activeChatIndex)
		: "No chats";
	const isBusy = sending || busy;
	const unreadOutcome =
		chats.find((chat) => chat.unread === "failed")?.unread ??
		chats.find((chat) => chat.unread)?.unread;

	const forceScrollOnNextLayout = useRef(false);
	const scrollToBottom = useCallback((force = false) => {
		if (force) {
			followTranscript.current = true;
			forceScrollOnNextLayout.current = true;
			return;
		}
		const element = transcriptElement.current;
		if (!element || !followTranscript.current) return;
		scrollTranscriptToBottom(element);
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: transcript, streaming, error, and busy state intentionally trigger this layout effect; DOM refs carry mutable scroll state.
	useLayoutEffect(() => {
		const switchedChat = previousActiveChatId.current !== activeChatId;
		previousActiveChatId.current = activeChatId;
		const forceScroll = forceScrollOnNextLayout.current;
		forceScrollOnNextLayout.current = false;
		if (forceScroll || switchedChat) {
			followTranscript.current = true;
			const element = transcriptElement.current;
			if (element) scrollTranscriptToBottom(element);
			return;
		}
		scrollToBottom();
	}, [
		activeChatId,
		error,
		isBusy,
		scrollToBottom,
		streamingSegments,
		transcript,
	]);

	// Docking, floating and collapsing change only the size of the transcript.
	useEffect(() => {
		const element = transcriptElement.current;
		if (!element) return;
		const observer = new ResizeObserver(() => scrollToBottom());
		observer.observe(element);
		return () => observer.disconnect();
	}, [scrollToBottom]);

	const handleTranscriptScroll = () => {
		const element = transcriptElement.current;
		if (element) followTranscript.current = isTranscriptAtBottom(element);
	};

	const submit = () => {
		const value = draft.trim();
		if (!value || isBusy) return;
		if (onSend(value) !== false) scrollToBottom(true);
	};

	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		submit();
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		const action = composerEnterAction({
			key: event.key,
			shift: event.shiftKey,
			meta: event.metaKey,
			ctrl: event.ctrlKey,
			composing: event.nativeEvent.isComposing,
		});
		if (action.prevent) event.preventDefault();
		if (action.send) submit();
	};
	return (
		<aside className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-l bg-sidebar">
			<header className="min-w-0 shrink-0 space-y-3 border-b px-4 py-3">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<Bot className="size-4" aria-hidden />
						<h2 className="text-base font-semibold">Agent</h2>
					</div>
					<div className="flex items-center gap-1">
						<IconButton
							label="New chat"
							tooltip="Start a new agent conversation"
							busy={creatingChat}
							disabled={creatingChat}
							onClick={onNewChat}
						>
							<Plus aria-hidden />
						</IconButton>
						{panel ? (
							<>
								<IconButton
									label={
										panel.floating ? "Dock agent panel" : "Float agent panel"
									}
									tooltip={
										panel.floating
											? "Dock the panel beside the review"
											: "Float the panel over the review"
									}
									onClick={panel.onToggleFloating}
								>
									{panel.floating ? (
										<PanelRight aria-hidden />
									) : (
										<PictureInPicture2 aria-hidden />
									)}
								</IconButton>
								<IconButton
									label="Collapse agent panel"
									onClick={panel.onCollapse}
								>
									<PanelRightClose aria-hidden />
								</IconButton>
							</>
						) : null}
					</div>
				</div>
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								type="button"
								variant="outline"
								size="xs"
								className="w-full min-w-0 max-w-full justify-between"
								aria-label={
									unreadOutcome
										? `Switch chat, ${unreadOutcome === "failed" ? "a turn failed" : "new answer"} in another chat`
										: "Switch chat"
								}
							>
								<span className="min-w-0 flex-1 truncate text-left [overflow-wrap:anywhere]">
									{activeLabel}
								</span>
								{unreadOutcome ? (
									<ChatOutcomeIcon outcome={unreadOutcome} />
								) : null}
								<Badge variant="outline">{chats.length}</Badge>
								<ChevronDown className="size-4" aria-hidden />
							</Button>
						}
					/>
					<DropdownMenuContent className="w-[var(--anchor-width)] min-w-0 max-w-full text-xs">
						{chats.length === 0 ? (
							<DropdownMenuItem disabled>No chats</DropdownMenuItem>
						) : (
							chats.map((chat, index) => {
								const active = chat.id === activeChatId;
								return (
									<DropdownMenuItem
										key={chat.id}
										className="min-w-0 max-w-full text-xs"
										data-active={active ? "true" : "false"}
										aria-current={active ? "true" : undefined}
										onClick={() => onSelectChat(chat.id)}
									>
										{chat.busy ? (
											<Loader2
												className="size-4 animate-spin"
												role="img"
												aria-label="Turn running"
											/>
										) : chat.unread ? (
											<ChatOutcomeIcon outcome={chat.unread} />
										) : (
											<span className="size-4 shrink-0" aria-hidden />
										)}
										<span className="flex min-w-0 flex-1 flex-col">
											<span className="min-w-0 break-words whitespace-normal [overflow-wrap:anywhere]">
												{chatLabel(chat, index)}
											</span>
											<span className="shrink-0 text-[11px] text-muted-foreground">
												{[
													new Date(chat.createdAt).toLocaleTimeString(),
													chat.agent,
													chat.model,
												]
													.filter(Boolean)
													.join(" · ")}
											</span>
										</span>
										{active ? <Check className="size-4" aria-hidden /> : null}
									</DropdownMenuItem>
								);
							})
						)}
					</DropdownMenuContent>
				</DropdownMenu>
			</header>
			<div
				className="min-h-0 min-w-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-4 py-3"
				ref={transcriptElement}
				onScroll={handleTranscriptScroll}
			>
				{transcript.length === 0 &&
				!isBusy &&
				streamingSegments.every((segment) => segment.length === 0) ? (
					<p className="text-sm text-muted-foreground">
						Ask what changed, or select lines in a hunk for context.
					</p>
				) : null}
				{transcript.map((entry) => {
					if (entry.role === "assistant" && entry.text.length === 0)
						return null;
					const role = entry.role === "user" ? "user" : "assistant";
					const optimistic = role === "user" && entry.optimistic === true;
					return (
						<article
							className={`min-w-0 max-w-full overflow-hidden rounded-md border p-3 text-sm animate-in fade-in slide-in-from-bottom-1 duration-200 ease-out ${
								role === "user"
									? "ml-6 border-primary/20 bg-primary/15"
									: "bg-card"
							}`}
							key={`${entry.sessionId ?? "legacy"}-${entry.at}`}
							data-role={role}
							aria-live={role === "assistant" ? "polite" : undefined}
						>
							<strong className="mb-1 block text-xs font-medium text-muted-foreground">
								{role === "assistant" && entry.partial
									? "Assistant · partial reply"
									: roleLabel(entry.role)}
							</strong>
							<ChatMessageBody
								text={entry.text}
								worktreePath={worktreePath}
								onOpenFileRef={onOpenFileRef}
								{...(role === "user"
									? {
											sourceText: entry.sourceText,
											skillInvocations: entry.skillInvocations,
											skillRefs: entry.skills,
											optimistic,
											...(optimistic ? { skillNames: currentSkillNames } : {}),
										}
									: {})}
							/>
							{entry.tags.length > 0 ? (
								<ul className="mt-2 flex min-w-0 max-w-full flex-wrap gap-1.5">
									{entry.tags.map((tag) => (
										<li className="min-w-0 max-w-full" key={tagKey(tag)}>
											<Badge
												variant="secondary"
												className="h-auto max-w-full min-w-0 shrink justify-start gap-1 overflow-visible text-left whitespace-normal break-words font-mono text-[11px] leading-normal [overflow-wrap:anywhere]"
											>
												<span className="min-w-0 break-words whitespace-normal text-left [overflow-wrap:anywhere]">
													{tagLabel(tag)}
												</span>
											</Badge>
										</li>
									))}
								</ul>
							) : null}
						</article>
					);
				})}
				{streamingSegments.map((segment, index) =>
					segment.length > 0 ? (
						<article
							className="min-w-0 max-w-full overflow-hidden rounded-md border bg-card p-3 text-sm animate-in fade-in slide-in-from-bottom-1 duration-200 ease-out"
							key={streamingKeys.current[index]}
							data-role="assistant"
							data-streaming="true"
							aria-live="polite"
						>
							<strong className="mb-1 block text-xs font-medium text-muted-foreground">
								{index === streamingSegments.length - 1 && !sending
									? "Assistant · partial reply"
									: "Assistant"}
							</strong>
							<ChatMessageBody
								text={segment}
								worktreePath={worktreePath}
								onOpenFileRef={onOpenFileRef}
							/>
							<span
								aria-hidden
								className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-primary/80 align-text-bottom"
							/>
						</article>
					) : null,
				)}
				{tools.length > 0 ? (
					<section
						className="min-w-0 max-w-full space-y-1 text-xs text-muted-foreground"
						aria-label="Agent tool activity"
					>
						<div className="flex items-center gap-2 font-medium">
							<Wrench className="size-3.5" aria-hidden />
							<span>Tool activity</span>
						</div>
						<ul className="space-y-1">
							{tools.map((tool) => (
								<li
									className="flex min-w-0 items-start gap-2"
									key={`${tool.id}-${tool.name}`}
								>
									{tool.phase === "start" ? (
										<Loader2 className="size-3.5 animate-spin" aria-hidden />
									) : (
										<Check className="size-3.5 text-success" aria-hidden />
									)}
									<span className="min-w-0 flex-1 break-words whitespace-normal [overflow-wrap:anywhere]">
										{tool.name}
									</span>
									<span className="shrink-0">
										{tool.phase === "start" ? "running" : "done"}
									</span>
								</li>
							))}
						</ul>
					</section>
				) : null}
				{error ? (
					<Alert
						className="min-w-0 max-w-full overflow-hidden [overflow-wrap:anywhere]"
						variant="destructive"
					>
						{error}
					</Alert>
				) : null}
				{isBusy ? (
					<div
						className="flex items-center gap-2 text-xs text-muted-foreground"
						role="status"
					>
						<Loader2 className="size-4 animate-spin" aria-hidden="true" />
						<span>Thinking</span>
					</div>
				) : null}
			</div>
			<form
				className="min-w-0 shrink-0 space-y-2 border-t p-4"
				onSubmit={handleSubmit}
			>
				{tags.length > 0 ? (
					<div className="min-w-0 space-y-1.5">
						<div className="text-xs text-muted-foreground">Context tags</div>
						<div className="flex min-w-0 flex-wrap items-center gap-1.5">
							{tags.map((tag) => (
								<Badge
									key={tagKey(tag)}
									variant="secondary"
									className="h-auto max-w-full min-w-0 shrink justify-start gap-1 overflow-visible text-left whitespace-normal break-words font-mono text-[11px] leading-normal animate-in zoom-in-95 fade-in duration-150 ease-out [overflow-wrap:anywhere]"
									title={
										isDescriptionChatTag(tag) || isOnePagerChatTag(tag)
											? tag.quote
											: isFileChatTag(tag)
												? "Whole file"
												: isMarkdownChatTag(tag)
													? (tag.quote ?? "")
													: tag.hunk
									}
								>
									<span className="min-w-0 break-words whitespace-normal text-left [overflow-wrap:anywhere]">
										{tagLabel(tag)}
									</span>
									<IconButton
										label={`Remove tag ${tagLabel(tag)}`}
										size="icon-xs"
										onClick={() => onRemoveTag(tag)}
									>
										<X aria-hidden />
									</IconButton>
								</Badge>
							))}
							{onClearTags ? (
								<Button
									type="button"
									variant="ghost"
									size="xs"
									onClick={onClearTags}
								>
									<Eraser aria-hidden />
									Clear all
								</Button>
							) : null}
						</div>
					</div>
				) : null}
				<SkillTextarea
					aria-label="Chat message"
					className="min-h-20 resize-none"
					placeholder="Ask about this merge request (type / to open skills)"
					rows={4}
					value={draft}
					onChange={onDraftChange}
					onKeyDown={handleKeyDown}
					skills={skills}
					onOpenSkillsSettings={onOpenSkillsSettings}
					pickerRequest={0}
					inputRef={composerRef}
				/>
				<div className="flex min-w-0 items-center justify-between gap-2">
					{!isBusy ? (
						<p className="flex min-w-0 flex-col gap-1 text-[11px] leading-tight text-muted-foreground">
							<span>
								<Kbd className="h-5 min-w-5 px-1 text-[11px]">Enter</Kbd> to
								send
							</span>
							<span>
								<Kbd className="h-5 min-w-5 px-1 text-[11px]">Shift+Enter</Kbd>{" "}
								for a new line
							</span>
						</p>
					) : (
						<span />
					)}
					<div className="flex items-center gap-2">
						<Button
							type="submit"
							size="sm"
							disabled={isBusy || draft.trim().length === 0}
							aria-busy={isBusy ? "true" : undefined}
							aria-label={isBusy ? "Thinking" : undefined}
						>
							{isBusy ? (
								<Loader2 className="animate-spin" aria-hidden="true" />
							) : (
								<SendHorizontal aria-hidden />
							)}
							<span>Send</span>
						</Button>
						{isBusy ? (
							<Button
								type="button"
								variant="destructive"
								size="sm"
								aria-label="Stop"
								onClick={onStop}
								disabled={stopping}
							>
								<Square aria-hidden />
								{stopping ? "Stopping…" : "Stop"}
							</Button>
						) : null}
					</div>
				</div>
			</form>
		</aside>
	);
}
