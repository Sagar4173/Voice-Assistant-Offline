// Enhanced Message Component with Premium Visual Effects
import React, { useState, useRef, useEffect } from "react";
import {
  User,
  Bot,
  Volume2,
  VolumeX,
  Copy,
  Check,
  MoreHorizontal,
  Sparkles,
  Zap,
  Trash2,
} from "lucide-react";
import { ConversationMessage } from "@/types";

interface EnhancedMessageProps {
  message: ConversationMessage;
  onPlayAudio?: (text: string) => Promise<void>;
  onDelete?: (id: string) => void;
  isPlaying?: boolean;
  className?: string;
}

export default function EnhancedMessage({
  message,
  onPlayAudio,
  onDelete,
  isPlaying = false,
  className = "",
}: EnhancedMessageProps) {
  const [copied, setCopied] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const messageRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const isUser = message.type === "user";
  const isAssistant = message.type === "assistant";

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

  // Auto-scroll effect for new messages
  useEffect(() => {
    if (messageRef.current) {
      messageRef.current.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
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
      <div className={`flex ${isUser ? "justify-end" : "justify-start"} mb-6`}>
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
              <div className="relative z-10">
                <p className="text-sm sm:text-base leading-relaxed whitespace-pre-wrap">
                  {message.content}
                </p>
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
}
