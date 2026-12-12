import React, { useCallback } from "react";
import { Mic, Send, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/components/ui/cn";

export interface TranscriptReviewProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onRecordAgain: () => void;
  onCancel: () => void;
  isProcessing?: boolean;
  className?: string;
}

/**
 * The transcript is a draft, not a result: it is editable, and Send is the
 * only path that hands it to the assistant. Escape cancels, Cmd/Ctrl+Enter
 * sends, so the flow works without reaching for the mouse.
 */
export function TranscriptReview({
  value,
  onChange,
  onSend,
  onRecordAgain,
  onCancel,
  isProcessing = false,
  className,
}: TranscriptReviewProps) {
  const canSend = value.trim().length > 0 && !isProcessing;

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        if (canSend) onSend();
      }
    },
    [canSend, onCancel, onSend],
  );

  return (
    <section
      aria-labelledby="transcript-review-title"
      className={cn(
        "w-full max-w-md rounded-card border border-line bg-surface-raised p-4 shadow-e2 sm:p-5",
        "animate-fade-in-up motion-reduce:animate-none",
        className,
      )}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2
          id="transcript-review-title"
          className="text-micro font-medium uppercase tracking-wide text-ink-subtle"
        >
          Transcript
        </h2>
        <span className="text-micro text-ink-subtle">Edit before sending</span>
      </div>

      <label htmlFor="transcript-draft" className="sr-only">
        Your transcript — edit anything that came out wrong
      </label>
      <textarea
        id="transcript-draft"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        rows={3}
        autoFocus
        className={cn(
          "mt-2 w-full resize-y rounded-control border border-line bg-surface-sunken px-3 py-2.5",
          "font-sans text-body leading-relaxed text-ink",
          "placeholder:text-ink-subtle transition-colors duration-fast ease-token-out",
          "hover:border-line-strong focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-focus",
        )}
      />

      <div className="mt-3 flex flex-col gap-2 xs:flex-row">
        <Button
          variant="primary"
          className="flex-1"
          onClick={onSend}
          disabled={!canSend}
          leadingIcon={<Send aria-hidden="true" className="h-4 w-4" />}
        >
          Send
        </Button>
        <Button
          variant="secondary"
          className="flex-1"
          onClick={onRecordAgain}
          leadingIcon={<Mic aria-hidden="true" className="h-4 w-4" />}
        >
          Record again
        </Button>
      </div>

      <div className="mt-2 flex items-center justify-between gap-3">
        <p className="text-micro text-ink-subtle">
          <kbd className="rounded-xs border border-line px-1 font-mono">Ctrl</kbd>
          {" + "}
          <kbd className="rounded-xs border border-line px-1 font-mono">Enter</kbd> to send
        </p>
        <Button
          variant="ghost"
          size="sm"
          onClick={onCancel}
          leadingIcon={<X aria-hidden="true" className="h-4 w-4" />}
        >
          Cancel
        </Button>
      </div>
    </section>
  );
}
