// Enhanced Message Component with Premium Visual Effects & Markdown Rendering
import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  User,
  Bot,
  Volume2,
  VolumeX,
  Copy,
  Check,
  MoreHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ConversationMessage } from "@/types";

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
    <div className="my-3 rounded-xl overflow-hidden border border-dark-600/50 shadow-lg group/code">
      <div className="flex items-center justify-between px-4 py-1.5 bg-dark-700/90 border-b border-dark-600/40">
        <span className="text-[11px] font-mono text-gray-400 uppercase tracking-wider">
          {lang || "code"}
        </span>
        <div className="flex items-center space-x-3">
          <button
            onClick={handleCopy}
            className="flex items-center space-x-1.5 text-[11px] text-gray-400 hover:text-neon-green transition-colors duration-200"
            title="Copy code"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-neon-green" />
                <span className="text-neon-green font-medium">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>
          <div className="flex space-x-1">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-yellow-500/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-green-500/60" />
          </div>
        </div>
      </div>
      <pre className="p-4 bg-dark-900/80 overflow-x-auto scrollbar-thin scrollbar-thumb-neon-blue/20 scrollbar-track-transparent">
        <code className="text-sm font-mono leading-relaxed text-gray-200">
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
        <strong key={key++} className="font-semibold text-white">
          {match[2]}
        </strong>,
      );
    } else if (match[3]) {
      // `inline code`
      nodes.push(
        <code
          key={key++}
          className="px-1.5 py-0.5 rounded-md bg-dark-700/80 text-neon-green font-mono text-[0.85em] border border-dark-600/40"
        >
          {match[4]}
        </code>,
      );
    } else if (match[5]) {
      // *italic*
      nodes.push(
        <em key={key++} className="italic text-gray-200">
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
          className="text-neon-blue hover:text-neon-purple underline underline-offset-2 transition-colors"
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
      const cls =
        level === 1
          ? "text-lg font-bold text-white mt-4 mb-2"
          : level === 2
            ? "text-base font-semibold text-white mt-3 mb-1.5"
            : "text-sm font-semibold text-gray-200 mt-2 mb-1";
      elements.push(
        <div key={key++} className={cls}>
          {renderInline(text)}
        </div>,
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
            <span className="mt-2 w-1.5 h-1.5 rounded-full bg-neon-blue flex-shrink-0" />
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
            <span className="mt-0.5 w-5 h-5 rounded-full bg-gradient-to-r from-neon-blue/20 to-neon-purple/20 border border-neon-blue/30 flex items-center justify-center text-[10px] font-bold text-neon-blue flex-shrink-0">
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
      className={`group relative animate-slide-up ${className}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div className={`flex ${isUser ? "justify-end" : "justify-start"} mb-3`}>
        <div
          className={`flex ${
            isUser ? "flex-row-reverse" : "flex-row"
          } items-start space-x-3 max-w-[85%] lg:max-w-[70%]`}
        >
          {/* Avatar */}
          <div
            className={`relative flex-shrink-0 w-10 h-10 rounded-2xl flex items-center justify-center shadow-lg ${
              isUser
                ? "bg-gradient-to-r from-neon-blue to-neon-purple"
                : "bg-gradient-to-r from-neon-green to-neon-blue"
            }`}
          >
            {isUser ? (
              <User className="w-5 h-5 text-white" />
            ) : (
              <Bot className="w-5 h-5 text-white" />
            )}

            {/* Animated ring for assistant */}
            {isAssistant && (
              <div className="absolute inset-0 rounded-2xl bg-gradient-to-r from-neon-green to-neon-blue opacity-30 animate-ping"></div>
            )}

            {/* Premium sparkle effect */}
            {isAssistant && isHovered && (
              <div className="absolute -top-1 -right-1">
                <Sparkles className="w-3 h-3 text-neon-yellow animate-pulse" />
              </div>
            )}
          </div>

          {/* Message Content */}
          <div className={`relative ${isUser ? "mr-3" : "ml-3"}`}>
            {/* Message Bubble */}
            <div
              className={`relative p-4 rounded-2xl backdrop-blur-sm border transition-all duration-300 ${
                isUser
                  ? "bg-gradient-to-r from-neon-blue/90 to-neon-purple/90 text-white border-neon-blue/30 rounded-tr-sm shadow-[0_8px_32px_rgba(0,212,255,0.3)]"
                  : "bg-dark-800/60 text-gray-100 border-dark-600/50 rounded-tl-sm shadow-[0_8px_32px_rgba(0,0,0,0.3)]"
              } ${isHovered ? "transform scale-[1.02]" : ""}`}
            >
              {/* Background Animation for Assistant Messages */}
              {isAssistant && (
                <div className="absolute inset-0 bg-gradient-to-r from-neon-green/5 via-transparent to-neon-blue/5 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
              )}

              {/* Message Text */}
              <div className="relative z-10 text-sm sm:text-base">
                {isAssistant ? (
                  <div className="markdown-content space-y-1">
                    {renderedContent}
                  </div>
                ) : (
                  <p className="leading-relaxed whitespace-pre-wrap">
                    {message.content}
                  </p>
                )}
                {isStreaming && (
                  <span className="inline-block w-0.5 h-4 bg-neon-blue animate-pulse ml-0.5 align-text-bottom" />
                )}
              </div>

              {/* Timestamp */}
              <div
                className={`text-xs mt-2 opacity-70 ${
                  isUser ? "text-blue-100" : "text-gray-400"
                }`}
              >
                {new Date(message.timestamp).toLocaleTimeString("en-US", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </div>
            </div>

            {/* Action Buttons */}
            <div
              className={`flex items-center space-x-2 mt-2 transition-all duration-300 ${
                isHovered
                  ? "opacity-100 translate-y-0"
                  : "opacity-0 translate-y-2"
              } ${isUser ? "justify-end" : "justify-start"}`}
            >
              {/* Copy Button */}
              <button
                onClick={copyToClipboard}
                className="group/btn relative p-2 bg-dark-800/60 hover:bg-dark-700/60 rounded-lg border border-dark-600/50 hover:border-neon-blue/50 transition-all duration-200 backdrop-blur-sm"
                title="Copy message"
              >
                <div className="absolute inset-0 bg-gradient-to-r from-neon-blue/10 to-neon-purple/10 rounded-lg opacity-0 group-hover/btn:opacity-100 transition-opacity duration-200"></div>
                {copied ? (
                  <Check className="w-4 h-4 text-neon-green relative z-10" />
                ) : (
                  <Copy className="w-4 h-4 text-gray-400 group-hover/btn:text-neon-blue relative z-10 transition-colors duration-200" />
                )}
              </button>

              {/* Play Audio Button (Assistant only) */}
              {isAssistant && onPlayAudio && (
                <button
                  onClick={handlePlayAudio}
                  disabled={isPlaying}
                  className="group/btn relative p-2 bg-dark-800/60 hover:bg-dark-700/60 rounded-lg border border-dark-600/50 hover:border-neon-green/50 transition-all duration-200 backdrop-blur-sm disabled:opacity-50"
                  title={isPlaying ? "Playing..." : "Play audio"}
                >
                  <div className="absolute inset-0 bg-gradient-to-r from-neon-green/10 to-neon-blue/10 rounded-lg opacity-0 group-hover/btn:opacity-100 transition-opacity duration-200"></div>
                  {isPlaying ? (
                    <div className="relative z-10 flex items-center justify-center">
                      <div className="w-4 h-4 border-2 border-neon-green border-t-transparent rounded-full animate-spin"></div>
                    </div>
                  ) : (
                    <Volume2 className="w-4 h-4 text-gray-400 group-hover/btn:text-neon-green relative z-10 transition-colors duration-200" />
                  )}
                </button>
              )}

              {/* More Actions */}
              <div className="relative" ref={menuRef}>
                <button
                  onClick={() => setShowMoreMenu(!showMoreMenu)}
                  className="group/btn relative p-2 bg-dark-800/60 hover:bg-dark-700/60 rounded-lg border border-dark-600/50 hover:border-neon-purple/50 transition-all duration-200 backdrop-blur-sm"
                  title="More actions"
                >
                  <div className="absolute inset-0 bg-gradient-to-r from-neon-purple/10 to-neon-pink/10 rounded-lg opacity-0 group-hover/btn:opacity-100 transition-opacity duration-200"></div>
                  <MoreHorizontal className="w-4 h-4 text-gray-400 group-hover/btn:text-neon-purple relative z-10 transition-colors duration-200" />
                </button>

                {showMoreMenu && (
                  <div
                    className={`absolute bottom-full mb-1 ${isUser ? "right-0" : "left-0"} bg-dark-800/95 backdrop-blur-xl border border-dark-600/50 rounded-lg shadow-xl shadow-black/30 py-1 min-w-[140px] z-20`}
                  >
                    <button
                      onClick={() => {
                        copyToClipboard();
                        setShowMoreMenu(false);
                      }}
                      className="w-full flex items-center space-x-2 px-3 py-2 text-sm text-gray-300 hover:text-white hover:bg-dark-600/50 transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </button>
                    {isAssistant && onPlayAudio && (
                      <button
                        onClick={() => {
                          handlePlayAudio();
                          setShowMoreMenu(false);
                        }}
                        className="w-full flex items-center space-x-2 px-3 py-2 text-sm text-gray-300 hover:text-white hover:bg-dark-600/50 transition-colors"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>Read aloud</span>
                      </button>
                    )}
                    {onDelete && (
                      <button
                        onClick={() => {
                          onDelete(message.id);
                          setShowMoreMenu(false);
                        }}
                        className="w-full flex items-center space-x-2 px-3 py-2 text-sm text-red-400 hover:text-red-300 hover:bg-dark-600/50 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
