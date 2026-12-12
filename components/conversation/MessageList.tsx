import React from "react";
import { Square, Volume2 } from "lucide-react";
import EnhancedMessage from "@/components/EnhancedMessage";
import { Button } from "@/components/ui/Button";
import { SkeletonText } from "@/components/ui/Skeleton";
import type { ConversationMessage } from "@/types";

export interface MessageListProps {
  messages: ConversationMessage[];
  scrollRef: React.RefObject<HTMLDivElement | null>;
  isProcessing: boolean;
  hasStreamedText: boolean;
  isSpeaking: boolean;
  onPlayAudio: (text: string) => Promise<void>;
  onDelete: (id: string) => void;
  onStopSpeaking: () => void;
  onOpenSettings?: () => void;
}

export function MessageList({
  messages,
  scrollRef,
  isProcessing,
  hasStreamedText,
  isSpeaking,
  onPlayAudio,
  onDelete,
  onStopSpeaking,
}: MessageListProps) {
  return (
    <div
      ref={scrollRef}
      className="flex-1 overflow-y-auto overscroll-contain px-1 py-5 sm:px-2"
      aria-live="polite"
      aria-relevant="additions text"
      aria-busy={isProcessing}
      aria-label="Conversation transcript"
    >
      {messages.map((message) => (
        <EnhancedMessage
          key={message.id}
          message={message}
          onPlayAudio={onPlayAudio}
          onDelete={onDelete}
          isPlaying={isSpeaking}
        />
      ))}

      {/* Thinking state: mirrors the eventual answer's shape, no layout jump */}
      {isProcessing && !hasStreamedText && (
        <div className="mb-8 flex gap-3" role="status" aria-label="Assistant is thinking">
          <div className="mt-1 h-6 w-6 shrink-0 rounded-chip bg-accent-soft" />
          <div className="min-w-0 flex-1">
            <p className="mb-2 text-micro uppercase tracking-[0.06em] text-ink-subtle">
              Assistant
            </p>
            <SkeletonText lines={2} widths={["72%", "48%"]} />
          </div>
        </div>
      )}

      {isSpeaking && !isProcessing && (
        <div className="mb-4 flex items-center gap-3 rounded-card border border-line bg-surface px-3 py-2">
          <Volume2 aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
          <span className="text-small text-ink-muted">Reading the answer aloud</span>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={onStopSpeaking}
            leadingIcon={<Square className="h-3.5 w-3.5 fill-current" />}
          >
            Stop
          </Button>
        </div>
      )}
    </div>
  );
}
