import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/components/ui/cn";

export interface VoiceErrorNoticeProps {
  message: string;
  onRetry: () => void;
  retryingDisabled?: boolean;
  className?: string;
}

/**
 * Every capture failure ends here with the real cause in words the user can
 * act on. Retry starts a new capture; typing stays available below it.
 */
export function VoiceErrorNotice({
  message,
  onRetry,
  retryingDisabled = false,
  className,
}: VoiceErrorNoticeProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col gap-3 rounded-control border border-warning/40 bg-warning-soft p-3.5",
        "animate-fade-in-up motion-reduce:animate-none",
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0 text-warning"
        />
        <p className="text-small leading-relaxed text-ink">{message}</p>
      </div>
      <div className="flex flex-wrap gap-2 pl-[26px]">
        <Button
          variant="secondary"
          size="sm"
          onClick={onRetry}
          disabled={retryingDisabled}
          leadingIcon={<RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />}
        >
          Try again
        </Button>
        <span className="self-center text-micro text-ink-subtle">
          or type below
        </span>
      </div>
    </div>
  );
}
