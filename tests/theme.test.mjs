import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const {
  DEFAULT_THEME_MODE,
  THEME_BOOT_SCRIPT,
  THEME_MODES,
  THEME_STORAGE_KEY,
  formatThemeMode,
  isThemeMode,
  nextThemeMode,
  parseThemeMode,
  readStoredThemeMode,
  resolveTheme,
  storeThemeMode,
} = load("utils/theme.js");

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

test("system is the default mode and stored modes are parsed strictly", () => {
  assert.equal(DEFAULT_THEME_MODE, "system");
  assert.deepEqual([...THEME_MODES], ["system", "light", "dark"]);
  assert.equal(parseThemeMode("light"), "light");
  assert.equal(parseThemeMode("dark"), "dark");
  assert.equal(parseThemeMode("system"), "system");
  assert.equal(parseThemeMode("LIGHT"), "system");
  assert.equal(parseThemeMode(""), "system");
  assert.equal(parseThemeMode(null), "system");
  assert.equal(isThemeMode("sepia"), false);
});

test("system resolves against the OS preference, explicit modes never do", () => {
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
});

test("the toggle cycles system -> light -> dark -> system", () => {
  assert.equal(nextThemeMode("system"), "light");
  assert.equal(nextThemeMode("light"), "dark");
  assert.equal(nextThemeMode("dark"), "system");
});

test("reading a stored mode falls back to system when absent or broken", () => {
  assert.equal(readStoredThemeMode(null), "system");
  assert.equal(readStoredThemeMode(memoryStorage()), "system");
  assert.equal(
    readStoredThemeMode(memoryStorage({ [THEME_STORAGE_KEY]: "light" })),
    "light",
  );
  assert.equal(
    readStoredThemeMode(memoryStorage({ [THEME_STORAGE_KEY]: "neon" })),
    "system",
  );

  const throwing = {
    getItem() {
      throw new Error("storage disabled");
    },
  };
  assert.equal(readStoredThemeMode(throwing), "system");
});

test("writing persists the mode and survives a throwing storage", () => {
  const storage = memoryStorage();
  assert.equal(storeThemeMode(storage, "dark"), true);
  assert.equal(storage.data.get(THEME_STORAGE_KEY), "dark");
  assert.equal(storeThemeMode(null, "dark"), false);

  const throwing = {
    getItem: () => null,
    setItem() {
      throw new Error("quota");
    },
    removeItem() {},
  };
  assert.equal(storeThemeMode(throwing, "light"), false);
});

test("the boot script agrees with this module and sets the theme before paint", () => {
  assert.match(THEME_BOOT_SCRIPT, /data-theme/);
  assert.match(THEME_BOOT_SCRIPT, /prefers-color-scheme: dark/);
  assert.ok(THEME_BOOT_SCRIPT.includes(JSON.stringify(THEME_STORAGE_KEY)));
  assert.match(THEME_BOOT_SCRIPT, /"light"/);
  assert.match(THEME_BOOT_SCRIPT, /"dark"/);
  // It runs in <head>, so it must be valid, dependency-free JavaScript.
  assert.doesNotThrow(() => new Function(THEME_BOOT_SCRIPT));
});

test("mode labels are user facing", () => {
  assert.equal(formatThemeMode("system"), "System");
  assert.equal(formatThemeMode("light"), "Light");
  assert.equal(formatThemeMode("dark"), "Dark");
});
