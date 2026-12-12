import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { load } from "./helpers.mjs";

const repoRoot = path.join(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const fs = require("node:fs");

const workerSource = fs.readFileSync(
  path.join(repoRoot, "public", "workers", "llm-worker.js"),
  "utf8",
);

const MODEL_PREFIX = "/models/Xenova/flan-t5-small/";
const manifest = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "models", "manifest.json"), "utf8"),
);
const MODEL_REVISION = manifest.tiers.find((tier) => tier.installable).revision.slice(0, 8);
const MODEL_CACHE_NAME = `voice-assistant-models-${MODEL_REVISION}`;
const STALE_MODEL_CACHE = "voice-assistant-models-00000000";

/**
 * Stand-in for the service worker's model cache, as seen from the LLM worker.
 * The stale-revision bucket holds the same files, so a test that finds the model
 * proves the worker ignored it rather than merely missing it.
 */
function fakeCacheStorage(cachedUrls = []) {
  const store = new Set(cachedUrls.map(String));
  const opened = [];
  return {
    opened,
    async keys() {
      return ["voice-assistant-app-shell", STALE_MODEL_CACHE, MODEL_CACHE_NAME];
    },
    async open(name) {
      opened.push(name);
      const isCurrent = name === MODEL_CACHE_NAME;
      return {
        async match(key) {
          const url = typeof key === "string" ? key : String(key?.url ?? key);
          return isCurrent && store.has(url) ? { cached: true, url } : undefined;
        },
      };
    },
  };
}

/** Controllable timers so a 120 s deadline can be exercised in milliseconds. */
function fakeTimers() {
  const scheduled = [];
  return {
    scheduled,
    setTimeout(fn, ms) {
      const entry = { fn, ms, cleared: false };
      scheduled.push(entry);
      return entry;
    },
    clearTimeout(entry) {
      if (entry) entry.cleared = true;
    },
    fire(ms) {
      const due = scheduled.filter((entry) => entry.ms === ms && !entry.cleared);
      for (const entry of due) entry.fn();
      return due.length;
    },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function until(predicate, what) {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/**
 * Runs the real llm-worker.js with only its dynamic vendor import replaced and
 * `fetch` injected, so the test can see exactly which URLs the worker asks for.
 */
function startLlmWorker({
  headOk = () => false,
  headStatus,
  headThrows = false,
  pipeline,
  cacheStorage,
  timers,
} = {}) {
  const posted = [];
  const handlers = {};
  const fetchCalls = [];
  let pipelineCalls = [];

  const stubTransformers = {
    env: {},
    pipeline: async (task, modelId, options) => {
      pipelineCalls.push({ task, modelId, options });
      if (pipeline) return pipeline(options);
      const generate = async (prompt, generationOptions) => {
        pipelineCalls.push({ prompt, generationOptions });
        return [{ generated_text: "Local answer." }];
      };
      return generate;
    },
  };

  const patched = workerSource.replace(
    'await import("/vendor/transformers.min.js")',
    "__stubTransformers",
  );
  assert.notEqual(patched, workerSource, "vendor import specifier not found in llm-worker.js");

  const fakeSelf = {
    postMessage: (message) => posted.push(message),
    addEventListener: (type, handler) => {
      handlers[type] = handler;
    },
    Transformers: undefined,
  };
  const quietConsole = { log() {}, warn() {}, error() {}, info() {}, debug() {} };

  const fakeFetch = async (url, options = {}) => {
    fetchCalls.push({ url: String(url), method: options.method ?? "GET" });
    if (headThrows) throw new TypeError("Failed to fetch");
    const ok = headOk(String(url));
    return {
      ok,
      status: ok ? 200 : (headStatus ?? 404),
      headers: { get: () => (ok ? "1" : "0") },
    };
  };

  new Function(
    "self",
    "console",
    "__stubTransformers",
    "fetch",
    "caches",
    "setTimeout",
    "clearTimeout",
    patched,
  )(
    fakeSelf,
    quietConsole,
    stubTransformers,
    fakeFetch,
    cacheStorage,
    timers ? timers.setTimeout : globalThis.setTimeout,
    timers ? timers.clearTimeout : globalThis.clearTimeout,
  );

  const dispatch = (data) => handlers.message({ data });
  const waitFor = async (predicate) => {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const found = posted.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`message not posted: ${posted.map((m) => m.type).join(",")}`);
  };

  return { dispatch, posted, waitFor, fetchCalls, pipelineCalls: () => pipelineCalls, stubTransformers };
}

test("resolution: a missing installation reports MODEL_NOT_INSTALLED and stays local", async () => {
  const worker = startLlmWorker({ headOk: () => false });
  await worker.dispatch({ type: "INITIALIZE", id: "init-1" });

  const status = await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "error");
  assert.equal(status.payload.code, "MODEL_NOT_INSTALLED");
  assert.match(status.payload.error, /not installed/i);
  assert.match(status.payload.error, /npm run models:fetch/);
  assert.match(status.payload.error, /onnx\/encoder_model_quantized\.onnx/);

  const initialized = await worker.waitFor(
    (m) => m.type === "INITIALIZED" && m.payload.status !== "loading",
  );
  assert.equal(initialized.payload.status, "error");
  assert.equal(initialized.payload.code, "MODEL_NOT_INSTALLED");
  assert.ok(
    worker.posted.some((m) => m.type === "INITIALIZED" && m.payload.status === "loading"),
    "the worker must acknowledge INITIALIZE before the model is ready",
  );

  assert.equal(worker.fetchCalls.length, 6, "preflight must probe exactly the six required files");
  for (const call of worker.fetchCalls) {
    assert.equal(call.method, "HEAD");
    assert.ok(call.url.startsWith(MODEL_PREFIX), `unexpected preflight URL ${call.url}`);
  }
  assert.equal(worker.pipelineCalls().length, 0, "no pipeline may be created without a model");
});

test("preflight: a cached model is found while offline, with no network probe", async () => {
  // Learn the six URLs from a normal preflight, then serve them from cache only.
  const probe = startLlmWorker({ headOk: () => false });
  await probe.dispatch({ type: "INITIALIZE", id: "init-urls" });
  await probe.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "error");
  const urls = probe.fetchCalls.map((call) => call.url);
  assert.equal(urls.length, 6);

  const cacheStorage = fakeCacheStorage(urls);
  const worker = startLlmWorker({ headThrows: true, cacheStorage });
  await worker.dispatch({ type: "INITIALIZE", id: "init-offline" });

  const ready = await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "ready");
  assert.equal(ready.payload.status, "ready");
  assert.equal(worker.fetchCalls.length, 0, "a cached model must not be probed over the network");
  assert.equal(cacheStorage.opened.length, 6, "each file is looked up in the model cache");
  assert.equal(worker.pipelineCalls()[0].task, "text2text-generation");
});

test("preflight: an unreachable network is MODEL_PROBE_FAILED, not MODEL_NOT_INSTALLED", async () => {
  const worker = startLlmWorker({ headThrows: true, cacheStorage: fakeCacheStorage([]) });
  await worker.dispatch({ type: "INITIALIZE", id: "init-offline-missing" });

  const status = await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "error");
  assert.equal(status.payload.code, "MODEL_PROBE_FAILED");
  assert.match(status.payload.error, /could not check/i);
  assert.doesNotMatch(status.payload.error, /is not installed/i);
  assert.equal(worker.pipelineCalls().length, 0);
});

test("preflight: a server error is a probe failure, a 404 is a genuinely missing file", async () => {
  const serverError = startLlmWorker({ headStatus: 500 });
  await serverError.dispatch({ type: "INITIALIZE", id: "init-500" });
  const failed = await serverError.waitFor(
    (m) => m.type === "LOAD_STATUS" && m.payload.status === "error",
  );
  assert.equal(failed.payload.code, "MODEL_PROBE_FAILED");
  assert.match(failed.payload.error, /HTTP 500/);

  const notFound = startLlmWorker({ headOk: () => false }); // defaults to 404
  await notFound.dispatch({ type: "INITIALIZE", id: "init-404" });
  const missing = await notFound.waitFor(
    (m) => m.type === "LOAD_STATUS" && m.payload.status === "error",
  );
  assert.equal(missing.payload.code, "MODEL_NOT_INSTALLED");
});

test("resolution: environment is configured for local-only resolution", async () => {
  const worker = startLlmWorker({ headOk: () => true });
  await worker.dispatch({ type: "INITIALIZE", id: "init-2" });
  await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "ready");

  const env = worker.stubTransformers.env;
  assert.equal(env.allowLocalModels, true);
  assert.equal(env.allowRemoteModels, false);
  assert.equal(env.localModelPath, "/models/");
  assert.equal(
    env.useBrowserCache,
    false,
    "the service worker owns model caching; the bundle must not open a second transformers-cache",
  );

  const [{ task, modelId, options }] = worker.pipelineCalls();
  assert.equal(task, "text2text-generation");
  assert.equal(modelId, "Xenova/flan-t5-small");
  assert.equal(options.quantized, true, "2.17.2 must be told to use the _quantized files");
});

test("resolution: an installed but unreadable model reports MODEL_CORRUPT", async () => {
  const worker = startLlmWorker({
    headOk: () => true,
    pipeline: () => {
      throw new Error("Deserialize tensor failed: invalid protobuf");
    },
  });
  await worker.dispatch({ type: "INITIALIZE", id: "init-3" });

  const status = await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "error");
  assert.equal(status.payload.code, "MODEL_CORRUPT");
  assert.match(status.payload.error, /protobuf/);
});

test("resolution: generation keeps the existing prompt, parameters and message contract", async () => {
  const worker = startLlmWorker({ headOk: () => true });
  await worker.dispatch({ type: "INITIALIZE", id: "init-4" });
  await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "ready");
  worker.posted.length = 0;

  await worker.dispatch({
    type: "GENERATE",
    id: "gen-1",
    payload: { text: "What is the weather?", history: [] },
  });

  const result = await worker.waitFor((m) => m.id === "gen-1");
  assert.equal(result.type, "RESULT");
  assert.equal(result.payload.text, "Local answer.");

  const generation = worker.pipelineCalls().find((call) => call.generationOptions);
  assert.deepEqual(generation.generationOptions, {
    max_new_tokens: 256,
    temperature: 0.7,
    do_sample: true,
    top_p: 0.95,
  });
  assert.match(generation.prompt, /### Instruction:\nWhat is the weather\?/);
  assert.match(generation.prompt, /### Response:\n$/);
});

test("resolution: GENERATE before a model is loaded returns a coded error, not empty text", async () => {
  const worker = startLlmWorker({ headOk: () => false });
  await worker.dispatch({ type: "INITIALIZE", id: "init-5" });
  await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "error");
  worker.posted.length = 0;

  await worker.dispatch({ type: "GENERATE", id: "gen-2", payload: { text: "hi", history: [] } });
  const error = await worker.waitFor((m) => m.id === "gen-2");

  assert.equal(error.type, "ERROR");
  assert.equal(error.payload.code, "MODEL_NOT_INSTALLED");
  assert.equal(error.payload.text, undefined);
});

test("resolution: the vendored Transformers.js build resolves only local paths", async () => {
  const originalFetch = globalThis.fetch;
  const hadSelf = "self" in globalThis;
  const originalSelf = globalThis.self;
  // The bundle touches `self` while its modules initialise.
  globalThis.self = globalThis;

  const Transformers = require(path.join(repoRoot, "public", "vendor", "transformers.min.js"));
  assert.equal(typeof Transformers.pipeline, "function");

  const requested = [];
  Transformers.env.allowLocalModels = true;
  Transformers.env.allowRemoteModels = false;
  Transformers.env.localModelPath = "/models/";
  Transformers.env.useBrowserCache = false;

  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : String(input?.url ?? input);
    requested.push(url);
    return { ok: false, status: 404, headers: { get: () => "0" }, arrayBuffer: async () => new ArrayBuffer(0) };
  };

  try {
    await assert.rejects(
      Transformers.pipeline("text2text-generation", "Xenova/flan-t5-small", { quantized: true }),
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (hadSelf) globalThis.self = originalSelf;
    else delete globalThis.self;
  }

  assert.ok(requested.length > 0, "the bundle must request the model files");
  for (const url of requested) {
    assert.doesNotMatch(url, /huggingface\.co|cdn\.|https?:\/\//i, `remote request escaped: ${url}`);
  }
  assert.ok(
    requested.some((url) => url.startsWith(MODEL_PREFIX) || url.includes(MODEL_PREFIX)),
    `expected a request under ${MODEL_PREFIX}, saw ${requested.join(", ")}`,
  );
});

test("preflight: an older revision's cached weights are not an installation", async () => {
  // The stale bucket holds every file, but the worker must only trust the cache
  // keyed by the pinned revision; offline, that is a probe failure, not "missing".
  const staleOnly = {
    opened: [],
    async keys() {
      return [STALE_MODEL_CACHE, "voice-assistant-app-shell"];
    },
    async open(name) {
      this.opened.push(name);
      return {
        async match() {
          return { cached: true };
        },
      };
    },
  };
  const worker = startLlmWorker({ headThrows: true, cacheStorage: staleOnly });
  await worker.dispatch({ type: "INITIALIZE", id: "init-stale" });

  const status = await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "error");
  assert.equal(status.payload.code, "MODEL_PROBE_FAILED");
  assert.equal(staleOnly.opened.length, 0, "a stale-revision cache must never be opened");
  assert.equal(worker.pipelineCalls().length, 0);
});

test("worker: a late result after the generation timeout is dropped, and the slot stays taken", async () => {
  const timers = fakeTimers();
  const answer = deferred();
  let generatorCalled = false;
  const worker = startLlmWorker({
    headOk: () => true,
    timers,
    pipeline: () => async () => {
      generatorCalled = true;
      return answer.promise;
    },
  });
  await worker.dispatch({ type: "INITIALIZE", id: "init-timeout" });
  await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "ready");
  worker.posted.length = 0;

  // The message handler awaits the model call, so a pending generation is
  // dispatched without awaiting the handler itself.
  void worker.dispatch({ type: "GENERATE", id: "gen-slow", payload: { text: "hi", history: [] } });
  await until(() => generatorCalled, "the model call to start");

  const fired = timers.fire(120000);
  assert.ok(fired >= 1, "the generation must hold a timeout timer");
  const timeout = await worker.waitFor((m) => m.id === "gen-slow");
  assert.equal(timeout.type, "ERROR");
  assert.equal(timeout.payload.code, "GENERATION_TIMEOUT");

  // While the abandoned call is still running the pipeline must not be re-entered.
  await worker.dispatch({ type: "GENERATE", id: "gen-while-slow", payload: { text: "again", history: [] } });
  const busy = await worker.waitFor((m) => m.id === "gen-while-slow");
  assert.equal(busy.type, "ERROR");
  assert.equal(busy.payload.code, "GENERATION_BUSY");

  answer.resolve([{ generated_text: "Late answer." }]);
  await until(() => !worker.posted.some((m) => m.id === "gen-slow" && m.type === "RESULT"), "the late result");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(
    worker.posted.some((m) => m.type === "RESULT" && m.id === "gen-slow"),
    false,
    "a result that arrives after the timeout must never reach the page",
  );

  // The slot is free again once the model call actually returned.
  await worker.dispatch({ type: "GENERATE", id: "gen-after", payload: { text: "ok", history: [] } });
  const result = await worker.waitFor((m) => m.id === "gen-after");
  assert.equal(result.type, "RESULT");
  assert.equal(result.payload.text, "Late answer.");
});

test("worker: a second GENERATE while one is running is refused, and the first still answers", async () => {
  const answer = deferred();
  let calls = 0;
  const worker = startLlmWorker({
    headOk: () => true,
    pipeline: () => async () => {
      calls += 1;
      return answer.promise;
    },
  });
  await worker.dispatch({ type: "INITIALIZE", id: "init-busy" });
  await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "ready");
  worker.posted.length = 0;

  void worker.dispatch({ type: "GENERATE", id: "gen-first", payload: { text: "one", history: [] } });
  await until(() => calls === 1, "the first generation");
  await worker.dispatch({ type: "GENERATE", id: "gen-second", payload: { text: "two", history: [] } });

  const refused = await worker.waitFor((m) => m.id === "gen-second");
  assert.equal(refused.type, "ERROR");
  assert.equal(refused.payload.code, "GENERATION_BUSY");
  assert.equal(calls, 1, "the pipeline must never be entered twice at once");

  answer.resolve([{ generated_text: "First answer." }]);
  const first = await worker.waitFor((m) => m.id === "gen-first");
  assert.equal(first.type, "RESULT");
  assert.equal(first.payload.text, "First answer.");
});

test("worker: UNLOAD disposes the pipeline, drops the running generation and resets the state", async () => {
  let disposed = false;
  const answer = deferred();
  const worker = startLlmWorker({
    headOk: () => true,
    pipeline: () =>
      Object.assign(
        async () => answer.promise,
        {
          dispose() {
            disposed = true;
          },
        },
      ),
  });
  await worker.dispatch({ type: "INITIALIZE", id: "init-unload" });
  await worker.waitFor((m) => m.type === "LOAD_STATUS" && m.payload.status === "ready");
  worker.posted.length = 0;

  void worker.dispatch({ type: "GENERATE", id: "gen-unload", payload: { text: "hi", history: [] } });
  await worker.dispatch({ type: "UNLOAD", id: "unload-1" });

  const unloaded = await worker.waitFor((m) => m.type === "UNLOADED");
  assert.equal(unloaded.id, "unload-1");
  assert.equal(unloaded.payload.isLoaded, false);
  assert.equal(disposed, true, "the pipeline must be disposed, not merely dropped");

  answer.resolve([{ generated_text: "Too late." }]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(worker.posted.some((m) => m.type === "RESULT"), false, "an unloaded model answers nothing");

  await worker.dispatch({ type: "GENERATE", id: "gen-after-unload", payload: { text: "hi", history: [] } });
  const refused = await worker.waitFor((m) => m.id === "gen-after-unload");
  assert.equal(refused.type, "ERROR");
  assert.equal(refused.payload.code, "MODEL_NOT_LOADED");
});

// --- shared worker client -------------------------------------------------

const { LocalLLMClient } = load("utils/llmClient.js");

function fakeWorker({ acknowledgeUnload = true } = {}) {
  const listeners = [];
  const posted = [];
  const worker = {
    posted,
    postMessage(message) {
      posted.push(message);
      // The real worker disposes the pipeline and answers UNLOADED.
      if (acknowledgeUnload && message.type === "UNLOAD") {
        queueMicrotask(() => worker.emit({ type: "UNLOADED", id: message.id }));
      }
    },
    addEventListener(type, listener) {
      if (type === "message") listeners.push(listener);
    },
    terminate() {
      this.terminated = true;
    },
    emit(data) {
      for (const listener of listeners) listener({ data });
    },
  };
  return worker;
}

test("client: one worker is shared by every consumer and nothing loads on creation", async () => {
  let created = 0;
  const worker = fakeWorker();
  const client = new LocalLLMClient(() => {
    created += 1;
    return worker;
  });

  assert.equal(created, 0, "constructing the client must not start a worker");
  assert.equal(client.getSnapshot().status, "idle");

  const a = [];
  const b = [];
  const offA = client.subscribe((state) => a.push(state.status));
  client.subscribe((state) => b.push(state.status));

  const loading = client.ensureLoaded();
  assert.equal(created, 1, "the first ensureLoaded() creates the single worker");
  assert.deepEqual(worker.posted.map((m) => m.type), ["INITIALIZE"]);

  worker.emit({ type: "LOAD_STATUS", payload: { status: "loading", progress: 0.4 } });
  assert.equal(client.getSnapshot().progress, 0.4);

  worker.emit({ type: "LOAD_STATUS", payload: { status: "ready", model: "Xenova/flan-t5-small" } });
  await loading;
  assert.equal(client.getSnapshot().status, "ready");
  assert.ok(a.at(-1) === "ready" && b.at(-1) === "ready", "every subscriber sees the same state");

  // A second call must reuse the loaded model, not post another INITIALIZE.
  await client.ensureLoaded();
  assert.equal(worker.posted.filter((m) => m.type === "INITIALIZE").length, 1);
  assert.equal(created, 1);

  offA();
  assert.equal(a.length > 0, true);
  client.destroy();
  assert.equal(worker.terminated, true);
});

test("client: missing and corrupt models map to distinct statuses", async () => {
  const worker = fakeWorker();
  const client = new LocalLLMClient(() => worker);

  const load = client.ensureLoaded();
  worker.emit({
    type: "LOAD_STATUS",
    payload: { status: "error", code: "MODEL_NOT_INSTALLED", error: "not installed" },
  });
  await assert.rejects(load, /not installed/);
  assert.equal(client.getSnapshot().status, "not-installed");
  assert.equal(client.getSnapshot().code, "MODEL_NOT_INSTALLED");

  const retry = client.retryLoad();
  worker.emit({
    type: "LOAD_STATUS",
    payload: { status: "error", code: "MODEL_CORRUPT", error: "bad tensor" },
  });
  await assert.rejects(retry, /bad tensor/);
  assert.equal(client.getSnapshot().status, "corrupt");

  // A probe failure is its own state, not "not installed": the model may be fine.
  const probe = client.retryLoad();
  worker.emit({
    type: "LOAD_STATUS",
    payload: {
      status: "error",
      code: "MODEL_PROBE_FAILED",
      error: "Could not check whether the local AI model is installed",
    },
  });
  await assert.rejects(probe, /could not check/i);
  assert.equal(client.getSnapshot().status, "error");
  assert.equal(client.getSnapshot().code, "MODEL_PROBE_FAILED");

  client.destroy();
});

test("client: generation is refused while the model is not ready", async () => {
  const worker = fakeWorker();
  const client = new LocalLLMClient(() => worker);
  await assert.rejects(client.generateResponse("hi"), /not ready/);
  assert.equal(worker.posted.length, 0, "no worker traffic before a load");
  client.destroy();
});

test("client: retryLoad shares the in-flight load instead of orphaning it", async () => {
  const worker = fakeWorker();
  const client = new LocalLLMClient(() => worker);

  const fromFallback = client.ensureLoaded();
  const fromSettings = client.retryLoad(); // "Load Model" pressed while the fallback loads
  assert.equal(fromSettings, fromFallback, "both callers must await the same promise");
  assert.equal(worker.posted.filter((m) => m.type === "INITIALIZE").length, 1, "one load only");

  worker.emit({ type: "LOAD_STATUS", payload: { status: "ready" } });
  await Promise.all([fromFallback, fromSettings]);
  assert.equal(client.getSnapshot().status, "ready");

  // Once loaded, a further click resolves immediately and stays idempotent.
  await client.retryLoad();
  assert.equal(worker.posted.filter((m) => m.type === "INITIALIZE").length, 1);
  client.destroy();
});

test("client: removeModel unloads the worker, deletes only model caches and resets to idle", async () => {
  let created = 0;
  const first = fakeWorker();
  const second = fakeWorker();
  const client = new LocalLLMClient(() => {
    created += 1;
    return created === 1 ? first : second;
  });

  const loading = client.ensureLoaded();
  first.emit({ type: "LOAD_STATUS", payload: { status: "ready" } });
  await loading;
  assert.equal(client.getSnapshot().status, "ready");

  const inFlight = client.generateResponse("hello");
  const deleted = [];
  const storage = {
    async keys() {
      return [
        "voice-assistant-v1.0.2-static",
        "voice-assistant-v1.0.2-dynamic",
        STALE_MODEL_CACHE,
        MODEL_CACHE_NAME,
      ];
    },
    async delete(name) {
      deleted.push(name);
      return true;
    },
  };

  const { removedCaches } = await client.removeModel(storage);

  assert.deepEqual(
    deleted.sort(),
    [STALE_MODEL_CACHE, MODEL_CACHE_NAME].sort(),
    "only model caches may be deleted; the app shell must survive",
  );
  assert.deepEqual(removedCaches.sort(), [STALE_MODEL_CACHE, MODEL_CACHE_NAME].sort());
  assert.equal(first.posted.some((m) => m.type === "UNLOAD"), true, "the worker is told to unload");
  assert.equal(first.terminated, true, "the pipeline's WASM heap is released by terminating");
  assert.equal(client.getSnapshot().status, "idle", "the UI falls back to 'not loaded'");
  assert.equal(client.getSnapshot().error, null);
  await assert.rejects(inFlight, /removed/, "a generation in flight is abandoned, not answered");

  // The next load must not reuse the discarded worker.
  const reload = client.ensureLoaded();
  assert.equal(created, 2, "a fresh worker is created after a removal");
  assert.deepEqual(second.posted.map((m) => m.type), ["INITIALIZE"]);
  second.emit({ type: "LOAD_STATUS", payload: { status: "ready" } });
  await reload;
  assert.equal(client.getSnapshot().status, "ready");

  client.destroy();
});

test("client: a cache deletion that fails is reported instead of claimed as done", async () => {
  const worker = fakeWorker();
  const client = new LocalLLMClient(() => worker);
  const loading = client.ensureLoaded();
  worker.emit({ type: "LOAD_STATUS", payload: { status: "ready" } });
  await loading;

  const failing = {
    async keys() {
      return [MODEL_CACHE_NAME];
    },
    async delete() {
      throw new Error("The operation is insecure.");
    },
  };

  await assert.rejects(client.removeModel(failing), /insecure/);
  assert.equal(client.getSnapshot().error, "The operation is insecure.");
  assert.equal(worker.terminated, true, "the worker is still unloaded");
  client.destroy();
});

test("client: removal still completes when the worker never acknowledges the unload", async () => {
  const worker = fakeWorker({ acknowledgeUnload: false });
  const client = new LocalLLMClient(() => worker);
  const loading = client.ensureLoaded();
  worker.emit({ type: "LOAD_STATUS", payload: { status: "ready" } });
  await loading;

  const started = Date.now();
  const { removedCaches } = await client.removeModel({
    async keys() {
      return [MODEL_CACHE_NAME];
    },
    async delete() {
      return true;
    },
  });

  assert.equal(worker.terminated, true, "terminate() frees the worker either way");
  assert.deepEqual(removedCaches, [MODEL_CACHE_NAME]);
  assert.ok(Date.now() - started < 5000, "the wait for UNLOADED must be bounded");
  assert.equal(client.getSnapshot().status, "idle");
  client.destroy();
});

test("client: with no Cache Storage the model removal still reports no caches", async () => {
  const worker = fakeWorker();
  const client = new LocalLLMClient(() => worker);
  const loading = client.ensureLoaded();
  worker.emit({ type: "LOAD_STATUS", payload: { status: "ready" } });
  await loading;

  const { removedCaches } = await client.removeModel({
    async keys() {
      return ["voice-assistant-v1.0.2-static"];
    },
    async delete() {
      return true;
    },
  });
  assert.deepEqual(removedCaches, [], "an empty result is not an error");
  assert.equal(client.getSnapshot().status, "idle");
  client.destroy();
});

test("resolution: the bundle opens no duplicate transformers-cache bucket", async () => {
  const hadSelf = "self" in globalThis;
  const hadCaches = "caches" in globalThis;
  const originalSelf = globalThis.self;
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  // The bundle touches `self` while its modules initialise.
  globalThis.self = globalThis;

  const opened = [];
  const emptyCache = {
    async match() {
      return undefined;
    },
    async put() {},
    async addAll() {},
  };
  globalThis.caches = {
    async open(name) {
      opened.push(String(name));
      return emptyCache;
    },
    async match() {
      return undefined;
    },
    async keys() {
      return [...opened];
    },
  };
  globalThis.fetch = async () => ({
    ok: false,
    status: 404,
    headers: { get: () => "0" },
    arrayBuffer: async () => new ArrayBuffer(0),
  });

  const Transformers = require(path.join(repoRoot, "public", "vendor", "transformers.min.js"));
  Transformers.env.allowLocalModels = true;
  Transformers.env.allowRemoteModels = false;
  Transformers.env.localModelPath = "/models/";

  const loadPipeline = async () => {
    try {
      await Transformers.pipeline("text2text-generation", "Xenova/flan-t5-small", { quantized: true });
    } catch {
      // Only the cache buckets opened matter here.
    }
  };

  try {
    // Positive control: with browser caching on, the bundle does open its own bucket.
    Transformers.env.useBrowserCache = true;
    opened.length = 0;
    await loadPipeline();
    assert.ok(
      opened.includes("transformers-cache"),
      `expected the bundle to open transformers-cache, saw ${opened.join(",")}`,
    );

    // What the worker sets: the service worker's model cache is the only copy.
    Transformers.env.useBrowserCache = false;
    opened.length = 0;
    await loadPipeline();
    assert.deepEqual(opened, [], "no cache bucket may be opened when useBrowserCache is false");
  } finally {
    globalThis.fetch = originalFetch;
    if (hadCaches) globalThis.caches = originalCaches;
    else delete globalThis.caches;
    if (hadSelf) globalThis.self = originalSelf;
    else delete globalThis.self;
  }
});
