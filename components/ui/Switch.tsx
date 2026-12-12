import React, { useId } from "react";
import { cn } from "./cn";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
}

/**
 * A switch with a 44px hit area. The visible track is smaller, the button is
 * not — touch targets are never below the token size.
 */
export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  disabled = false,
  className,
  id,
}: SwitchProps) {
  const generatedId = useId();
  const controlId = id ?? `${generatedId}-switch`;
  const descriptionId = description ? `${controlId}-description` : undefined;

  return (
    <div className={cn("flex items-start justify-between gap-4", className)}>
      <div className="min-w-0">
        <label
          htmlFor={controlId}
          className="block cursor-pointer font-sans text-body text-ink"
        >
          {label}
        </label>
        {description && (
          <p id={descriptionId} className="mt-0.5 text-small text-ink-muted">
            {description}
          </p>
        )}
      </div>
      <button
        id={controlId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={descriptionId}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "relative inline-flex h-11 w-14 shrink-0 items-center justify-center rounded-chip",
          "transition-colors duration-fast ease-token-out",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
          "disabled:cursor-not-allowed disabled:opacity-45",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex h-7 w-12 items-center rounded-chip border px-0.5",
            "transition-colors duration-base ease-token-out",
            checked
              ? "border-transparent bg-accent-solid"
              : "border-line-strong bg-surface-sunken",
          )}
        >
          <span
            className={cn(
              "h-6 w-6 rounded-chip shadow-e1 transition-transform duration-base ease-token-out motion-reduce:transition-none",
              checked
                ? "translate-x-5 bg-accent-fg"
                : "translate-x-0 bg-ink-subtle",
            )}
          />
        </span>
      </button>
    </div>
  );
}
