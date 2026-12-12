import React, { forwardRef } from "react";
import { cn } from "./cn";
import type { ButtonVariant } from "./Button";

export type IconButtonSize = "sm" | "md" | "lg";

const VARIANTS: Record<Exclude<ButtonVariant, "danger">, string> = {
  primary: "bg-accent-solid text-accent-fg hover:bg-accent-solid-hover",
  secondary:
    "border border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-raised",
  ghost: "text-ink-muted hover:bg-surface-raised hover:text-ink",
};

const SIZES: Record<IconButtonSize, string> = {
  sm: "h-9 w-9 rounded-control",
  md: "h-11 w-11 rounded-control",
  lg: "h-12 w-12 rounded-card",
};

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> {
  /** Required: an icon-only control needs an accessible name. */
  label: string;
  variant?: Exclude<ButtonVariant, "danger">;
  size?: IconButtonSize;
  icon: React.ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      label,
      variant = "ghost",
      size = "md",
      icon,
      className,
      type = "button",
      ...props
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        title={label}
        className={cn(
          "inline-flex items-center justify-center transition-colors duration-fast ease-token-out",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
          "disabled:pointer-events-none disabled:opacity-45",
          VARIANTS[variant],
          SIZES[size],
          className,
        )}
        {...props}
      >
        <span aria-hidden="true" className="inline-flex [&>svg]:h-5 [&>svg]:w-5">
          {icon}
        </span>
      </button>
    );
  },
);
