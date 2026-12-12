import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_THEME_MODE,
  FALLBACK_THEME,
  THEME_STORAGE_KEY,
  nextThemeMode,
  parseThemeMode,
  readStoredThemeMode,
  resolveTheme,
  storeThemeMode,
  type ResolvedTheme,
  type ThemeMode,
} from "@/utils/theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

const THEME_COLORS: Record<ResolvedTheme, string> = {
  dark: "#0e0f11",
  light: "#fafaf8",
};

function getMediaQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return null;
  }
  return window.matchMedia(DARK_QUERY);
}

/** Keep <html data-theme>, color-scheme and the browser chrome in sync. */
export function applyResolvedTheme(theme: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (root.getAttribute("data-theme") !== theme) {
    root.setAttribute("data-theme", theme);
  }
  root.style.colorScheme = theme;
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  if (meta) meta.content = THEME_COLORS[theme];
}

function systemPrefersDark(): boolean {
  return getMediaQuery()?.matches ?? true;
}

function browserStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export interface ThemeController {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  cycleMode: () => void;
}

/**
 * Reads the persisted preference (default `system`), applies it to <html>,
 * follows OS changes while in `system`, and stays in sync across tabs.
 */
export function useTheme(): ThemeController {
  const [mode, setModeState] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(FALLBACK_THEME);
  const modeRef = useRef<ThemeMode>(DEFAULT_THEME_MODE);

  const apply = useCallback((nextMode: ThemeMode) => {
    const resolved = resolveTheme(nextMode, systemPrefersDark());
    modeRef.current = nextMode;
    setModeState(nextMode);
    setResolvedTheme(resolved);
    applyResolvedTheme(resolved);
  }, []);

  useEffect(() => {
    // The stored preference lives outside React; adopting it after mount keeps
    // the server render deterministic (the boot script already painted it).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    apply(readStoredThemeMode(browserStorage()));

    const media = getMediaQuery();
    const onMediaChange = () => {
      if (modeRef.current === "system") apply("system");
    };
    media?.addEventListener("change", onMediaChange);

    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
      apply(parseThemeMode(event.newValue));
    };
    window.addEventListener("storage", onStorage);

    return () => {
      media?.removeEventListener("change", onMediaChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [apply]);

  const setMode = useCallback(
    (nextMode: ThemeMode) => {
      storeThemeMode(browserStorage(), nextMode);
      apply(nextMode);
    },
    [apply],
  );

  const cycleMode = useCallback(() => {
    setMode(nextThemeMode(modeRef.current));
  }, [setMode]);

  return { mode, resolvedTheme, setMode, cycleMode };
}
