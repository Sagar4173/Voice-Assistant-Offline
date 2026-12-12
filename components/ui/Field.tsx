import React, { useId } from "react";
import { cn } from "./cn";

/** Shared control styling so inputs match the design system. */
export const fieldControlClass =
  "w-full rounded-control border border-line bg-surface-sunken px-3 py-2.5 font-sans text-body text-ink " +
  "placeholder:text-ink-subtle transition-colors duration-fast ease-token-out " +
  "hover:border-line-strong focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-focus " +
  "disabled:cursor-not-allowed disabled:opacity-50";

export interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /** Single form control; receives id, aria-describedby and aria-invalid. */
  children: React.ReactElement<{
    id?: string;
    "aria-describedby"?: string;
    "aria-invalid"?: boolean;
    className?: string;
  }>;
  className?: string;
  /** Optional element rendered opposite the label (e.g. a counter). */
  labelAside?: React.ReactNode;
}

export function Field({
  label,
  hint,
  error,
  required = false,
  children,
  className,
  labelAside,
}: FieldProps) {
  const baseId = useId();
  const hintId = hint ? `${baseId}-hint` : undefined;
  const errorId = error ? `${baseId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  const control = React.cloneElement(children, {
    id: children.props.id ?? `${baseId}-control`,
    "aria-describedby": describedBy,
    "aria-invalid": error ? true : undefined,
    className: cn(
      fieldControlClass,
      error && "border-danger focus:border-danger",
      children.props.className,
    ),
  });

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor={children.props.id ?? `${baseId}-control`}
          className="font-sans text-small font-medium text-ink"
        >
          {label}
          {required && (
            <span className="ml-1 text-danger" aria-hidden="true">
              *
            </span>
          )}
        </label>
        {labelAside}
      </div>
      {control}
      {hint && !error && (
        <p id={hintId} className="text-small text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
