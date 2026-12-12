import React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/components/ui/cn";

export interface ErrorBannerProps {
  message: string;
  onDismiss: () => void;
  onRetry?: () => void;
  className?: string;
}

export function ErrorBanner({
  message,
  onDismiss,
  onRetry,
  className,
}: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-card border border-danger bg-danger-soft px-3 py-2.5",
        className,
      )}
    >
      <p className="min-w-0 flex-1 text-small text-ink">{message}</p>
      {onRetry && (
        <Button size="sm" variant="ghost" onClick={onRetry}>
          Retry
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        onClick={onDismiss}
        leadingIcon={<X className="h-3.5 w-3.5" />}
        aria-label="Dismiss error"
      >
        Dismiss
      </Button>
    </div>
  );
}
