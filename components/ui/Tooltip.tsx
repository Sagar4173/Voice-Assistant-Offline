import React, { useId, useState } from "react";
import { cn } from "./cn";

export interface TooltipProps {
  label: string;
  side?: "top" | "bottom";
  children: React.ReactNode;
  className?: string;
}

/**
 * Visual hint on hover and focus. The child control must carry its own
 * accessible name (aria-label); the tooltip is never the only source of it.
 */
export function Tooltip({
  label,
  side = "top",
  children,
  className,
}: TooltipProps) {
  const [visible, setVisible] = useState(false);
  const id = useId();

  return (
    <span
      className={cn("relative inline-flex", className)}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      {children}
      <span
        role="tooltip"
        id={id}
        aria-hidden={!visible}
        className={cn(
          "pointer-events-none absolute left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-xs border border-line bg-surface-raised px-2 py-1",
          "font-sans text-micro text-ink shadow-e1",
          "transition-opacity duration-fast ease-token-out motion-reduce:transition-none",
          side === "top" ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
          visible ? "opacity-100" : "opacity-0",
        )}
      >
        {label}
      </span>
    </span>
  );
}
