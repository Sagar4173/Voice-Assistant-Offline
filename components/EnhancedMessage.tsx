// Enhanced Message Component with Premium Visual Effects & Markdown Rendering
import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  User,
  Bot,
  Volume2,
  Copy,
  Check,
  MoreHorizontal,
  Trash2,
} from "lucide-react";
import { ConversationMessage } from "@/types";
import { IconButton } from "@/components/ui/IconButton";

// ─── Code Block with Copy Button ────────────────────────────────────────────

const CodeBlock = React.memo(function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy code:", err);
    }
  };

  return (
    <div className="group/code my-3 overflow-hidden rounded-card border border-line bg-surface-sunken">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="font-mono text-micro uppercase text-ink-subtle">
          {lang || "code"}
        </span>
        <button
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded px-1.5 py-1 text-micro text-ink-muted transition-colors duration-fast hover:text-ink focus-visible:text-ink"
          title="Copy code"
        >
          {copied ? (
            <>
              <Check aria-hidden="true" className="h-3.5 w-3.5 text-success" />
              <span className="font-medium text-success">Copied</span>
            </>
          ) : (
            <>
              <Copy aria-hidden="true" className="h-3.5 w-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-4">
        <code className="font-mono text-small leading-relaxed text-ink">
          {code}
        </code>
      </pre>
    </div>
  );
});

/** Parse inline markdown: **bold**, *italic*, `code`, [links](url) */
function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Regex: bold(**), inline code(`), italic(*), links
  const re =
    /(\*\*(.+?)\*\*)|(`([^`]+?)`)|(\*(.+?)\*)|(\[([^\]]+)\]\(([^)]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = re.exec(text)) !== null) {
    // Push text before match
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    if (match[1]) {
      // **bold**
      nodes.push(
        <strong key={key++} className="font-semibold text-ink">
          {match[2]}
        </strong>,
      );
    } else if (match[3]) {
      // `inline code`
      nodes.push(
        <code
          key={key++}
          className="rounded border border-line bg-surface-sunken px-1.5 py-0.5 font-mono text-[0.85em] text-accent"
        >
          {match[4]}
        </code>,
      );
    } else if (match[5]) {
      // *italic*
      nodes.push(
        <em key={key++} className="italic text-ink-muted">
          {match[6]}
        </em>,
      );
    } else if (match[7]) {
      // [text](url)
      nodes.push(
        <a
          key={key++}
          href={match[9]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-accent underline underline-offset-2 transition-colors duration-fast hover:text-accent-strong"
        >
          {match[8]}
        </a>,
      );
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

/** Parse a full markdown string into React elements */
function renderMarkdown(content: string): React.ReactNode {
  const lines = content.split("\n");
  const elements: React.ReactNode[] = [];
  let key = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // ── Fenced code block ───────────────────────────────────────────
    if (line.trimStart().startsWith("```")) {
      const lang = line.trimStart().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      const codeContent = codeLines.join("\n");
      elements.push(<CodeBlock key={key++} code={codeContent} lang={lang} />);
      continue;
    }

    // ── Headings h1-h3 ──────────────────────────────────────────────
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const Tag = (level === 1 ? "h2" : level === 2 ? "h3" : "h4") as
        | "h2"
        | "h3"
        | "h4";
      const cls =
        level === 1
          ? "mt-4 mb-2 font-display text-h3 font-semibold text-ink"
          : level === 2
            ? "mt-3 mb-1.5 font-display text-body-lg font-semibold text-ink"
            : "mt-2 mb-1 text-small font-semibold text-ink";
      elements.push(
        <Tag key={key++} className={cls}>
          {renderInline(text)}
        </Tag>,
      );
      i++;
      continue;
    }

    // ── Unordered list (- or *) ─────────────────────────────────────
    if (/^\s*[-*]\s+/.test(line)) {
      const items: React.ReactNode[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const text = lines[i].replace(/^\s*[-*]\s+/, "");
        items.push(
          <li key={key++} className="flex items-start space-x-2.5 py-0.5">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
            <span>{renderInline(text)}</span>
          </li>,
        );
        i++;
      }
      elements.push(
        <ul key={key++} className="my-2 space-y-0.5 pl-1">
          {items}
        </ul>,
      );
      continue;
    }

    // ── Ordered list (1. 2. 3.) ─────────────────────────────────────
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: React.ReactNode[] = [];
      let num = 1;
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const text = lines[i].replace(/^\s*\d+\.\s+/, "");
        items.push(
          <li key={key++} className="flex items-start space-x-2.5 py-0.5">
            <span className="mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border border-accent/40 bg-accent-soft text-micro font-semibold text-accent-strong">
              {num}
            </span>
            <span>{renderInline(text)}</span>
          </li>,
        );
        num++;
        i++;
      }
      elements.push(
        <ol key={key++} className="my-2 space-y-1 pl-1">
          {items}
        </ol>,
      );
      continue;
    }

    // ── Empty line (paragraph break) ────────────────────────────────
    if (line.trim() === "") {
      elements.push(<div key={key++} className="h-2" />);
      i++;
      continue;
    }

    // ── Regular paragraph ───────────────────────────────────────────
    elements.push(
      <p key={key++} className="leading-relaxed">
        {renderInline(line)}
      </p>,
    );
    i++;
  }

  return <>{elements}</>;
}

interface EnhancedMessageProps {
  message: ConversationMessage;
  onPlayAudio?: (text: string) => Promise<void>;
  onDelete?: (id: string) => void;
  isPlaying?: boolean;
  isStreaming?: boolean;
  className?: string;
}

export default React.memo(function EnhancedMessage({
  message,
  onPlayAudio,
  onDelete,
  isPlaying = false,
  isStreaming = false,
  className = "",
}: EnhancedMessageProps) {
  const [copied, setCopied] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const messageRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const isUser = message.type === "user";
  const isAssistant = message.type === "assistant";
  const renderedContent = useMemo(() => renderMarkdown(message.content), [message.content]);

  const copyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error("Failed to copy:", error);
    }
  };

  const handlePlayAudio = () => {
    if (onPlayAudio && isAssistant) {
      onPlayAudio(message.content);
    }
  };

  // Auto-scroll effect for new messages (only last message to avoid thrash)
  useEffect(() => {
    if (messageRef.current) {
      const parent = messageRef.current.parentElement;
      if (parent && parent.lastElementChild === messageRef.current) {
        messageRef.current.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }
    }
  }, []);

  // Close more menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    if (showMoreMenu) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showMoreMenu]);

  return (
    <div
      ref={messageRef}
      className={`group relative py-2 ${className}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div
        className={`flex gap-3 sm:gap-4 ${
          isUser ? "flex-row-reverse" : "flex-row"
        }`}
      >
        {/* Speaker marker */}
        <div
          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
            isUser
              ? "border-line bg-surface-sunken text-ink-muted"
              : "border-accent/30 bg-accent-soft text-accent"
          }`}
          aria-hidden="true"
        >
          {isUser ? (
            <User className="h-3.5 w-3.5" />
          ) : (
            <Bot className="h-3.5 w-3.5" />
          )}
        </div>

        <div className="min-w-0 max-w-[min(44rem,100%)] flex-1">
          <div
            className={`flex items-baseline gap-2 ${
              isUser ? "justify-end" : "justify-start"
            }`}
          >
            <span className="text-micro font-medium uppercase text-ink-subtle">
              {isUser ? "You" : "Assistant"}
            </span>
            <time
              dateTime={new Date(message.timestamp).toISOString()}
              className="text-micro tabular-nums text-ink-subtle/80"
            >
              {new Date(message.timestamp).toLocaleTimeString("en-US", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
          </div>

          <div
            className={`mt-1.5 text-body text-ink ${
              isUser
                ? "inline-block rounded-card bg-surface-raised px-3.5 py-2.5 text-left"
                : ""
            }`}
          >
            {isAssistant ? (
              <div className="space-y-1 [overflow-wrap:anywhere]">
                {renderedContent}
              </div>
            ) : (
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                {message.content}
              </p>
            )}
            {isStreaming && (
              <span className="ml-0.5 inline-block h-4 w-0.5 animate-pulse bg-accent align-text-bottom" />
            )}
          </div>
        </div>
      </div>

          {/* Row actions — quiet on pointer devices, always visible on touch */}
          <div
            className={`mt-1.5 flex items-center gap-1 transition-opacity duration-fast opacity-100 md:opacity-0 md:focus-within:opacity-100 ${
              isHovered || showMoreMenu ? "md:opacity-100" : ""
            } ${isUser ? "justify-end pe-[2.75rem]" : "justify-start ps-[2.75rem]"}`}
          >
            <IconButton
              label={copied ? "Copied" : "Copy message"}
              variant="ghost"
              size="sm"
              onClick={copyToClipboard}
              icon={
                copied ? (
                  <Check aria-hidden="true" className="h-3.5 w-3.5 text-success" />
                ) : (
                  <Copy aria-hidden="true" className="h-3.5 w-3.5" />
                )
              }
            />

            {isAssistant && onPlayAudio && (
              <IconButton
                label={isPlaying ? "Stop reading" : "Read aloud"}
                variant="ghost"
                size="sm"
                disabled={isPlaying}
                onClick={handlePlayAudio}
                icon={
                  isPlaying ? (
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                  ) : (
                    <Volume2 aria-hidden="true" className="h-3.5 w-3.5" />
                  )
                }
              />
            )}

            <div className="relative" ref={menuRef}>
              <IconButton
                label="More actions"
                variant="ghost"
                size="sm"
                onClick={() => setShowMoreMenu(!showMoreMenu)}
                icon={<MoreHorizontal aria-hidden="true" className="h-3.5 w-3.5" />}
              />

              {showMoreMenu && (
                <div
                  role="menu"
                  className={`absolute bottom-full z-20 mb-1 min-w-40 rounded-control border border-line bg-surface-raised py-1 shadow-e2 ${
                    isUser ? "right-0" : "left-0"
                  }`}
                >
                  <button
                    role="menuitem"
                    onClick={() => {
                      copyToClipboard();
                      setShowMoreMenu(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-small text-ink-muted transition-colors duration-fast hover:bg-surface-sunken hover:text-ink focus-visible:bg-surface-sunken focus-visible:text-ink"
                  >
                    <Copy aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>Copy</span>
                  </button>
                  {isAssistant && onPlayAudio && (
                    <button
                      role="menuitem"
                      onClick={() => {
                        handlePlayAudio();
                        setShowMoreMenu(false);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-small text-ink-muted transition-colors duration-fast hover:bg-surface-sunken hover:text-ink focus-visible:bg-surface-sunken focus-visible:text-ink"
                    >
                      <Volume2 aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>Read aloud</span>
                    </button>
                  )}
                  {onDelete && (
                    <button
                      role="menuitem"
                      onClick={() => {
                        onDelete(message.id);
                        setShowMoreMenu(false);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-small text-danger transition-colors duration-fast hover:bg-danger-soft focus-visible:bg-danger-soft"
                    >
                      <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
  );
});
