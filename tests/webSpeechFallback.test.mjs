import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const BUILD = path.resolve(here, "..", ".test-build");

/**
 * The compiled hooks keep the repo's "@/..." import specifiers, so map them
 * onto the compiled tree before anything is required.
 */
const Module = require("node:module");
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (typeof request === "string" && request.startsWith("@/")) {
    const target = path.join(BUILD, request.slice(2) + ".js");
    return originalResolve.call(this, target, ...rest);
  }
  return originalResolve.call(this, request, ...rest);
};

/** Minimal React runtime: enough to mount a hook and pump state changes. */
const runtimeStack = [];
const React = {
  useState(initial) {
    const r = runtimeStack[runtimeStack.length - 1];
    const slot = takeSlot(r);
    if (!("value" in slot)) {
      slot.value = typeof initial === "function" ? initial() : initial;
    }
    return [
      slot.value,
      (next) => {
        const value = typeof next === "function" ? next(slot.value) : next;
        if (Object.is(value, slot.value)) return;
        slot.value = value;
        r.dirty = true;
      },
    ];
  },
  useRef(initial) {
    const r = runtimeStack[runtimeStack.length - 1];
    const slot = takeSlot(r);
    if (!("ref" in slot)) slot.ref = { current: initial };
    return slot.ref;
  },
  useCallback(fn, deps) {
    return memoSlot(fn, deps);
  },
  useMemo(fn, deps) {
    return memoSlot(fn, deps, true);
  },
  useEffect(fn, deps) {
    const r = runtimeStack[runtimeStack.length - 1];
    const slot = takeSlot(r);
    if (!("deps" in slot) || depsChanged(slot.deps, deps)) {
      slot.deps = deps;
      r.pendingEffects.push({ slot, fn });
    }
  },
};

function memoSlot(fn, deps, compute) {
  const r = runtimeStack[runtimeStack.length - 1];
  const slot = takeSlot(r);
  if (!("deps" in slot) || depsChanged(slot.deps, deps)) {
    slot.deps = deps;
    slot.value = compute ? fn() : fn;
  }
  return slot.value;
}

function takeSlot(runtime) {
  const index = runtime.cursor++;
  if (!runtime.slots[index]) runtime.slots[index] = {};
  return runtime.slots[index];
}

function depsChanged(prev, next) {
  if (!prev || !next) return true;
  return prev.length !== next.length || prev.some((v, i) => !Object.is(v, next[i]));
}

function installReact() {
  const reactPath = require.resolve("react", { paths: [BUILD] });
  require.cache[reactPath] = {
    id: reactPath,
    filename: reactPath,
    loaded: true,
    exports: React,
  };
}

/** Fake Web Speech service; reports itself as supported. */
function installWebSpeechStub({ supported = true } = {}) {
  const target = path.join(BUILD, "utils", "webSpeechSTT.js");
  require.cache[target] = {
    id: target,
    filename: target,
    loaded: true,
    exports: {
      webSpeechSTT: {
        isSupported: () => supported,
        recognizeLive: async () => ({ text: "" }),
      },
    },
  };
}

/** Worker helpers with a controllable fake worker. */
const workersCreated = [];
let initShouldReject = false;
function installWorkerHelpersStub() {
  workersCreated.length = 0;
  const target = path.join(BUILD, "utils", "workerHelpers.js");
  const stub = {
    createWorkerWithFallback: () => {
      const listeners = { message: [], error: [] };
      const worker = {
        postMessage: () => {},
        terminate: () => {},
        addEventListener(type, handler) {
          (listeners[type] ||= []).push(handler);
        },
        removeEventListener() {},
        emit(type, data) {
          for (const handler of listeners[type] || []) handler({ data });
        },
      };
      workersCreated.push(worker);
      return worker;
    },
    initializeSTTWorker: async () => {
      if (initShouldReject) {
        throw new Error("Simulated STT worker initialization failure");
      }
      return true;
    },
    terminateWorker: () => {},
    getWorkerCapabilities: () => ({
      webWorkers: true,
      sharedArrayBuffer: false,
      simd: false,
    }),
  };
  require.cache[target] = {
    id: target,
    filename: target,
    loaded: true,
    exports: stub,
  };
}

function mountHook(hookFn, options) {
  const runtime = { slots: [], cursor: 0, dirty: true, pendingEffects: [], api: null };
  runtimeStack.push(runtime);
  try {
    let guard = 0;
    while (runtime.dirty && guard++ < 20) {
      runtime.dirty = false;
      runtime.cursor = 0;
      runtime.api = hookFn(options);
      const pending = runtime.pendingEffects;
      runtime.pendingEffects = [];
      for (const effect of pending) {
        if (typeof effect.slot.cleanup === "function") effect.slot.cleanup();
        const cleanup = effect.fn();
        effect.slot.cleanup = typeof cleanup === "function" ? cleanup : undefined;
      }
    }
  } finally {
    runtimeStack.pop();
  }
  const rerender = () => {
    runtimeStack.push(runtime);
    try {
      let guard = 0;
      while (runtime.dirty && guard++ < 20) {
        runtime.dirty = false;
        runtime.cursor = 0;
        runtime.api = hookFn(options);
        const pending = runtime.pendingEffects;
        runtime.pendingEffects = [];
        for (const effect of pending) {
          const cleanup = effect.fn();
          effect.slot.cleanup = typeof cleanup === "function" ? cleanup : undefined;
        }
      }
    } finally {
      runtimeStack.pop();
    }
    return runtime.api;
  };
  return { api: runtime.api, rerender };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

installReact();
installWebSpeechStub();
installWorkerHelpersStub();

const { defaultPreferences, useUserPreferences } = load("hooks/useUserPreferences.js");
const { useWebWorkers } = load("hooks/useWebWorkers.js");
const { webSpeechFallbackAllowed } = load("utils/webSpeechPolicy.js");
const { describeSttFailure } = load("utils/sttMessages.js");

async function settle(mounted, attempts = 10) {
  for (let i = 0; i < attempts; i++) {
    await flush();
    mounted.api = mounted.rerender();
  }
  return mounted.api;
}

test("webSpeechFallbackEnabled defaults to false", () => {
  assert.equal(defaultPreferences.webSpeechFallbackEnabled, false);
});

test("stored preferences cannot enable the fallback unless set explicitly", () => {
  const stored = { ...defaultPreferences };
  delete stored.webSpeechFallbackEnabled;
  const merged = { ...defaultPreferences, ...stored };
  assert.equal(merged.webSpeechFallbackEnabled, false);
});

test("policy: disabled preference prevents Web Speech", () => {
  assert.equal(
    webSpeechFallbackAllowed({ enabled: false, online: true, supported: true }),
    false,
  );
  assert.equal(
    webSpeechFallbackAllowed({ enabled: undefined, online: true, supported: true }),
    false,
  );
});

test("policy: enabled, supported and online allows Web Speech", () => {
  assert.equal(
    webSpeechFallbackAllowed({ enabled: true, online: true, supported: true }),
    true,
  );
});

test("policy: offline never allows Web Speech even when enabled", () => {
  assert.equal(
    webSpeechFallbackAllowed({ enabled: true, online: false, supported: true }),
    false,
  );
});

test("policy: unsupported browsers never allow Web Speech", () => {
  assert.equal(
    webSpeechFallbackAllowed({ enabled: true, online: true, supported: false }),
    false,
  );
});

test("hook: disabled preference keeps status error on init failure", async () => {
  initShouldReject = true;
  try {
    const mounted = mountHook(useWebWorkers, {
      webSpeechFallbackEnabled: false,
      online: true,
    });
    const api = await settle(mounted);
    assert.equal(api.status.stt, "error");
    assert.ok(api.sttError, "the real STT error is surfaced");
  } finally {
    initShouldReject = false;
  }
});

test("hook: explicit opt-in allows the fallback on init failure", async () => {
  initShouldReject = true;
  try {
    const mounted = mountHook(useWebWorkers, {
      webSpeechFallbackEnabled: true,
      online: true,
    });
    const api = await settle(mounted);
    assert.equal(api.status.stt, "fallback");
  } finally {
    initShouldReject = false;
  }
});

test("hook: offline blocks the fallback even when enabled", async () => {
  initShouldReject = true;
  try {
    const mounted = mountHook(useWebWorkers, {
      webSpeechFallbackEnabled: true,
      online: false,
    });
    const api = await settle(mounted);
    assert.equal(api.status.stt, "error");
  } finally {
    initShouldReject = false;
  }
});

test("hook: MODEL_NOT_INSTALLED surfaces as an error when fallback is off", async () => {
  const mounted = mountHook(useWebWorkers, {
    webSpeechFallbackEnabled: false,
    online: true,
  });
  await flush();
  const worker = workersCreated[workersCreated.length - 1];
  worker.emit("message", {
    type: "MODEL_LOADED",
    payload: {
      success: false,
      error: "MODEL_NOT_INSTALLED",
      code: "MODEL_NOT_INSTALLED",
    },
  });
  const api = await settle(mounted);
  assert.equal(api.status.stt, "error");
  assert.equal(api.sttModelStatus.code, "MODEL_NOT_INSTALLED");
  assert.equal(
    describeSttFailure({ code: "MODEL_NOT_INSTALLED" }, "whisper"),
    describeSttFailure(
      { message: "MODEL_NOT_INSTALLED", code: "MODEL_NOT_INSTALLED" },
      "whisper",
    ),
  );
  assert.match(
    describeSttFailure({ code: "MODEL_NOT_INSTALLED" }, "whisper"),
    /not installed/i,
  );
});

test("hook: MODEL_CORRUPT falls back only when explicitly enabled", async () => {
  const off = mountHook(useWebWorkers, {
    webSpeechFallbackEnabled: false,
    online: true,
  });
  await flush();
  workersCreated[workersCreated.length - 1].emit("message", {
    type: "MODEL_LOADED",
    payload: { success: false, error: "MODEL_CORRUPT", code: "MODEL_CORRUPT" },
  });
  const offApi = await settle(off);
  assert.equal(offApi.status.stt, "error");
  assert.equal(offApi.sttModelStatus.code, "MODEL_CORRUPT");
  assert.match(
    describeSttFailure({ code: "MODEL_CORRUPT" }, "whisper"),
    /damaged/i,
  );
});

test("hook: MODEL_CORRUPT with opt-in goes to fallback, not error", async () => {
  const on = mountHook(useWebWorkers, {
    webSpeechFallbackEnabled: true,
    online: true,
  });
  await flush();
  workersCreated[workersCreated.length - 1].emit("message", {
    type: "MODEL_LOADED",
    payload: { success: false, error: "MODEL_CORRUPT", code: "MODEL_CORRUPT" },
  });
  const onApi = await settle(on);
  assert.equal(onApi.status.stt, "fallback");
});

test("preferences hook exposes the preference and persists it", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
  const mounted = mountHook(useUserPreferences, undefined);
  assert.equal(mounted.api.preferences.webSpeechFallbackEnabled, false);
  mounted.api.updatePreference("webSpeechFallbackEnabled", true);
  const api = mounted.rerender();
  assert.equal(api.preferences.webSpeechFallbackEnabled, true);
  const stored = JSON.parse(store.get("voice-assistant-preferences"));
  assert.equal(stored.webSpeechFallbackEnabled, true);
  delete globalThis.localStorage;
});
