import { useEffect } from "react";

interface ShortcutMap {
  [key: string]: () => void;
}

export function useKeyboardShortcuts(shortcuts: ShortcutMap, enabled: boolean = true) {
  useEffect(() => {
    if (!enabled) return;
    function handleKeyDown(e: KeyboardEvent) {
      // Don't trigger when typing in input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.key === "Escape") shortcuts["Escape"]?.();
        return;
      }
      const key = e.key === " " ? "Space" : e.key;
      if (e.ctrlKey && key === "Enter") shortcuts["Ctrl+Enter"]?.();
      else if (e.ctrlKey && key === "k") shortcuts["Ctrl+k"]?.();
      else if (key === "t" && !e.ctrlKey && !e.metaKey) shortcuts["t"]?.();
      else if (key === "m" && !e.ctrlKey && !e.metaKey) shortcuts["m"]?.();
      else if (key === "Space") { e.preventDefault(); shortcuts["Space"]?.(); }
      else if (key === "Escape") shortcuts["Escape"]?.();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [shortcuts, enabled]);
}
