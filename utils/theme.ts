/**
 * Theme preference model.
 *
 * Pure helpers only — no window/document access at module scope, so the same
 * module runs in the browser, in tests and in the inline boot script builder.
 * The rendered theme is always `light` | `dark`; `system` is a mode that
 * resolves against the OS preference.
 */

export type ThemeMode = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "voice-assistant-theme";
export const THEME_MODES: readonly ThemeMode[] = ["system", "light", "dark"];
export const DEFAULT_THEME_MODE: ThemeMode = "system";
export const FALLBACK_THEME: ResolvedTheme = "dark";

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "system" || value === "light" || value === "dark";
}

export function parseThemeMode(value: unknown): ThemeMode {
  return isThemeMode(value) ? value : DEFAULT_THEME_MODE;
}

export function resolveTheme(
  mode: ThemeMode,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (mode === "light") return "light";
  if (mode === "dark") return "dark";
  return systemPrefersDark ? "dark" : "light";
}

/** system -> light -> dark -> system */
export function nextThemeMode(mode: ThemeMode): ThemeMode {
  const index = THEME_MODES.indexOf(mode);
  return THEME_MODES[(index + 1) % THEME_MODES.length];
}

/**
 * localStorage can throw (private mode, disabled storage) — callers need a
 * read that never breaks rendering.
 */
interface ReadableStorage {
  getItem(key: string): string | null;
}

interface WritableStorage extends ReadableStorage {
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function readStoredThemeMode(storage: ReadableStorage | null): ThemeMode {
  if (!storage) return DEFAULT_THEME_MODE;
  try {
    return parseThemeMode(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME_MODE;
  }
}

export function storeThemeMode(
  storage: WritableStorage | null,
  mode: ThemeMode,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(THEME_STORAGE_KEY, mode);
    return true;
  } catch {
    return false;
  }
}

export function formatThemeMode(mode: ThemeMode): string {
  return mode.charAt(0).toUpperCase() + mode.slice(1);
}

/**
 * Inline script injected in <head> so the correct theme is on <html> before
 * the first paint. Kept as a string constant so a test can assert the key,
 * the attribute and the media query stay in sync with this module.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var m=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(m!=="light"&&m!=="dark"){m="system";}var d=m==="dark"||(m==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var t=d?"dark":"light";var r=document.documentElement;r.setAttribute("data-theme",t);r.style.colorScheme=t;}catch(e){var r=document.documentElement;r.setAttribute("data-theme","${FALLBACK_THEME}");r.style.colorScheme="${FALLBACK_THEME}";}})();`;
