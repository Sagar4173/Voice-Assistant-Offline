import React from "react";
import { cn } from "./cn";

export type StatusTone = "idle" | "ready" | "busy" | "warning" | "error";

const DOT: Record<StatusTone, string> = {
  idle: "bg-ink-subtle",
  ready: "bg-success",
  busy: "bg-accent",
  warning: "bg-warning",
  error: "bg-danger",
};

const RING: Record<StatusTone, string> = {
  idle: "",
  ready: "ring-success-soft",
  busy: "ring-accent-soft",
  warning: "ring-warning-soft",
  error: "ring-danger-soft",
};

export interface StatusDotProps {
  tone: StatusTone;
  label?: string;
  className?: string;
  /** Pulses while busy; disabled automatically for reduced motion. */
  pulse?: boolean;
}

export function StatusDot({
  tone,
  label,
  className,
  pulse = tone === "busy",
}: StatusDotProps) {
  return (
    <span
      className={cn("inline-flex items-center gap-2 text-small", className)}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-block h-2 w-2 shrink-0 rounded-chip ring-4",
          DOT[tone],
          RING[tone],
          pulse && "animate-pulse motion-reduce:animate-none",
        )}
      />
      {label && <span className="text-ink-muted">{label}</span>}
    </span>
  );
}
