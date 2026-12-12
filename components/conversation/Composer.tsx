import React from "react";
import { ArrowUp, Mic, Square } from "lucide-react";
import ClientOnly from "@/components/ClientOnly";
import SmartVoiceInput from "@/components/SmartVoiceInput";
import { Button } from "@/components/ui/Button";
import { cn } from "@/components/ui/cn";
import { IconButton } from "@/components/ui/IconButton";

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  onSubmit: () => void;
  isProcessing: boolean;
  isStreaming: boolean;
  isSpeaking: boolean;
  onStopGeneration: () => void;
  onStopSpeaking: () => void;
  isReviewingTranscript: boolean;
  reviewSubmitDisabled: boolean;
  onReviewSubmit: () => void;
  onReviewCancel: () => void;
  onVoiceTranscript: (text: string, meta?: unknown) => void;
  onVoiceError: (message: string) => void;
  processAudio: (audio: Float32Array, sampleRate?: number) => Promise<string>;
  sttStatus: string;
  sttError?: string | null;
  placeholder?: string;
}

export function Composer({
  value,
  onChange,
  textareaRef,
  onSubmit,
  isProcessing,
  isStreaming,
  isSpeaking,
  onStopGeneration,
  onStopSpeaking,
  isReviewingTranscript,
  reviewSubmitDisabled,
  onReviewSubmit,
  onReviewCancel,
  onVoiceTranscript,
  onVoiceError,
  processAudio,
  sttStatus,
  sttError,
  placeholder = "Ask anything, or tap the mic and speak",
}: ComposerProps) {
  const resize = (element: HTMLTextAreaElement) => {
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  };

  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-line bg-surface-overlay px-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-2">
      {isReviewingTranscript && (
        <div
          role="group"
          aria-label="Voice transcript review"
          className="flex flex-wrap items-center gap-2 rounded-control border border-accent bg-accent-soft px-3 py-2"
        >
          <Mic aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
          <p className="min-w-0 flex-1 text-small text-ink" aria-live="polite">
            Voice transcript ready — edit it above, then send.
          </p>
          <Button
            size="sm"
            variant="primary"
            onClick={onReviewSubmit}
            disabled={reviewSubmitDisabled}
          >
            Send
          </Button>
          <Button size="sm" variant="ghost" onClick={onReviewCancel}>
            Cancel
          </Button>
        </div>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div
          className={cn(
            "flex items-end gap-2 rounded-card border border-line bg-surface px-2 py-1.5",
            "transition-colors duration-fast ease-token-out focus-within:border-accent",
            "focus-within:ring-2 focus-within:ring-focus focus-within:ring-offset-2 focus-within:ring-offset-canvas",
          )}
        >
          <label htmlFor="composer-input" className="sr-only">
            Message
          </label>
          <textarea
            id="composer-input"
            ref={textareaRef}
            value={value}
            onChange={(event) => {
              onChange(event.target.value);
              resize(event.target);
            }}
            onKeyDown={(event) => {
              // Never send while an IME is composing (Japanese, Chinese, Korean…).
              if (event.nativeEvent.isComposing) return;
              // Enter sends, Shift+Enter adds a newline, Ctrl+Enter sends too.
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                onSubmit();
              }
              if (event.key === "Enter" && event.ctrlKey) {
                event.preventDefault();
                onSubmit();
              }
            }}
            placeholder={placeholder}
            disabled={isProcessing}
            rows={1}
            className={cn(
              "flex-1 resize-none bg-transparent px-1.5 py-2.5 font-sans text-body text-ink",
              "max-h-40 scrollbar-thin placeholder:text-ink-subtle",
              "focus:outline-none disabled:cursor-not-allowed disabled:opacity-60",
            )}
          />

          <div className="flex shrink-0 items-center gap-1">
            {(isStreaming || isSpeaking) && (
              <IconButton
                size="sm"
                label={isStreaming ? "Stop generating" : "Stop speaking"}
                onClick={isStreaming ? onStopGeneration : onStopSpeaking}
                icon={<Square className="fill-current" />}
                className="border border-danger text-danger hover:bg-danger-soft"
              />
            )}

            <ClientOnly fallback={<span className="h-9 w-9" aria-hidden="true" />}>
              <SmartVoiceInput
                compact
                onTranscription={onVoiceTranscript}
                onError={(error: Error) => onVoiceError(error.message)}
                isProcessing={isProcessing}
                disabled={isSpeaking}
                sttProcessAudio={processAudio}
                sttStatus={sttStatus}
                sttError={sttError ?? undefined}
              />
            </ClientOnly>

            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={isProcessing || !value.trim()}
              aria-label="Send message"
              className="h-9 w-9 px-0"
            >
              <ArrowUp aria-hidden="true" className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
