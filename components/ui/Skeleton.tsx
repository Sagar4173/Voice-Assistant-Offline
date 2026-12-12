import React from "react";
import { cn } from "./cn";

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  width?: string | number;
  height?: string | number;
  rounded?: "sm" | "md" | "full";
}

/** Placeholders keep the final layout so content never shifts in. */
export function Skeleton({
  width,
  height = "1rem",
  rounded = "sm",
  className,
  style,
  ...props
}: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "bg-surface-raised animate-pulse motion-reduce:animate-none",
        rounded === "full"
          ? "rounded-chip"
          : rounded === "md"
            ? "rounded-card"
            : "rounded-xs",
        className,
      )}
      style={{ width, height, ...style }}
      {...props}
    />
  );
}

export interface SkeletonTextProps {
  lines?: number;
  className?: string;
  widths?: string[];
}

export function SkeletonText({
  lines = 3,
  className,
  widths = ["100%", "92%", "64%"],
}: SkeletonTextProps) {
  return (
    <div className={cn("flex flex-col gap-2", className)} role="status" aria-label="Loading">
      {Array.from({ length: lines }).map((_, index) => (
        <Skeleton
          key={index}
          height="0.75rem"
          width={widths[index % widths.length]}
        />
      ))}
    </div>
  );
}
