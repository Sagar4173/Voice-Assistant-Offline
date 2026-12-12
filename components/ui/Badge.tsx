import React from "react";
import { cn } from "./cn";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";
export type BadgeVariant = "soft" | "outline" | "solid";

const SOFT: Record<BadgeTone, string> = {
  neutral: "bg-surface-raised text-ink-muted",
  accent: "bg-accent-soft text-accent",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};

const OUTLINE: Record<BadgeTone, string> = {
  neutral: "border-line text-ink-muted",
  accent: "border-accent text-accent",
  success: "border-success text-success",
  warning: "border-warning text-warning",
  danger: "border-danger text-danger",
};

const SOLID: Record<BadgeTone, string> = {
  neutral: "bg-ink text-canvas",
  accent: "bg-accent-solid text-accent-fg",
  success: "bg-success text-canvas",
  warning: "bg-warning text-canvas",
  danger: "bg-danger-solid text-danger-fg",
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  variant?: BadgeVariant;
}

export function Badge({
  tone = "neutral",
  variant = "soft",
  className,
  children,
  ...props
}: BadgeProps) {
  const styles =
    variant === "solid" ? SOLID[tone] : variant === "outline" ? OUTLINE[tone] : SOFT[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-chip px-2 py-0.5 font-sans text-micro font-medium uppercase tracking-[0.06em]",
        variant === "outline" && "border bg-transparent",
        styles,
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}
