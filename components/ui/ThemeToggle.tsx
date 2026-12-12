import React from "react";
import { Moon, Monitor, Sun } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import { formatThemeMode, nextThemeMode } from "@/utils/theme";
import { IconButton } from "./IconButton";
import { Tooltip } from "./Tooltip";

const ICONS = {
  system: <Monitor />,
  light: <Sun />,
  dark: <Moon />,
} as const;

/**
 * One control, three states: system -> light -> dark. Reads as a chip so it
 * stays legible on any backdrop, including the legacy header surfaces.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { mode, resolvedTheme, cycleMode } = useTheme();
  const next = nextThemeMode(mode);

  return (
    <Tooltip
      label={`Theme: ${formatThemeMode(mode)}${mode === "system" ? ` (${resolvedTheme})` : ""} — switch to ${formatThemeMode(next)}`}
      side="bottom"
      className={className}
    >
      <IconButton
        label={`Theme: ${formatThemeMode(mode)}. Switch to ${formatThemeMode(next)}`}
        size="sm"
        icon={ICONS[mode]}
        onClick={cycleMode}
        data-testid="theme-toggle"
        className="border border-line bg-surface text-ink shadow-e1 hover:border-line-strong"
      />
    </Tooltip>
  );
}
