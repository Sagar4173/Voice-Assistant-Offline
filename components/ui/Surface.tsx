import React from "react";
import { cn } from "./cn";

export type SurfaceElevation = 0 | 1 | 2;
export type SurfacePadding = "none" | "sm" | "md" | "lg";

const PADDING: Record<SurfacePadding, string> = {
  none: "",
  sm: "p-3",
  md: "p-4 sm:p-5",
  lg: "p-5 sm:p-7",
};

const ELEVATION: Record<SurfaceElevation, string> = {
  0: "shadow-none",
  1: "shadow-e1",
  2: "shadow-e2",
};

export interface SurfaceProps extends React.HTMLAttributes<HTMLElement> {
  as?: "div" | "section" | "article" | "aside" | "header" | "footer" | "li";
  elevation?: SurfaceElevation;
  padding?: SurfacePadding;
  bordered?: boolean;
  raised?: boolean;
}

export function Surface({
  as: Tag = "div",
  elevation = 1,
  padding = "md",
  bordered = true,
  raised = false,
  className,
  children,
  ...props
}: SurfaceProps) {
  return (
    <Tag
      className={cn(
        "rounded-card",
        raised ? "bg-surface-raised" : "bg-surface",
        bordered && "border border-line",
        ELEVATION[elevation],
        PADDING[padding],
        className,
      )}
      {...props}
    >
      {children}
    </Tag>
  );
}
