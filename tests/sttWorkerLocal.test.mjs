import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.join(import.meta.dirname, "..");
const workerSource = fs.readFileSync(path.join(repoRoot, "public", "workers", "stt-worker.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "models", "manifest.json"), "utf8"));
const sttTier = manifest.tiers.find((tier) => tier.tier === "stt-lite");
const ORIGIN = "http://localhost";
const CACHE_NAME = `voice-assistant-stt-models-${sttTier.revision.slice(0, 8)}`;
const MODEL_BASE = `/models/${sttTier.modelId}/`;
const FILE_SIZES = Object.fromEntries(sttTier.files.map((file) => [`${MODEL_BASE}${file.path}`, file.bytes]));

function makeResponse(status = 200, length = null) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get(name) {
        if (name.toLowerCase() !== "content-length" || length === null) return null;
        return String(length);
      },
    },
  };
}

function makeCaches(entries = null) {
  const stores = new Map();
  if (entries) stores.set(CACHE_NAME, new Map(entries));
  const makeCache = (store) => ({
    async match(request) {
      // Cache matching resolves a relative URL against the worker's origin,
      // exactly as the browser does.
      const key = typeof request === "string" ? new URL(request, ORIGIN).toString() : request.url;
      return store.get(key);
    },
    async keys() {
      return [...store.keys()];
    },
  });
  return {
    stores,
    async keys() {
      return [...stores.keys()];
    },
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      return makeCache(stores.get(name));
    },
  };
}

/**
 * Runs the real stt-worker.js with its dynamic vendor import replaced by a stub,
 * plus fake Cache Storage and fetch. `head(url)` decides the probe answer; a
 * thrown error models an unreachable network.
 */
function startWorker({
  head = (url) => makeResponse(200, FILE_SIZES[url]),
  cachedAll = false,
  withLocation = true,
  pipelineFails = false,
} = {}) {
  const posted = [];
  const handlers = {};
  const fetchCalls = [];
  const pipelineCalls = [];
  const transcribeCalls = [];

  let disposeCount = 0;
  const stubTransformers = {
    env: {},
    pipeline: async (task, modelId, options) => {
      pipelineCalls.push({ task, modelId, options });
      if (pipelineFails) throw new Error("onnx runtime: failed to load model");
      const fn = async (audio, opts) => {
        transcribeCalls.push({ audio, opts });
        return { text: "hello world" };
      };
      fn.dispose = async () => {
        disposeCount += 1;
      };
      return fn;
    },
  };

  const entries = cachedAll
    ? sttTier.files.map((file) => [`${ORIGIN}${MODEL_BASE}${file.path}`, makeResponse(200, file.bytes)])
    : null;
  const caches = makeCaches(entries);

  const fetchStub = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    fetchCalls.push({ url, method: init.method || "GET" });
    return head(url);
  };

  const patched = workerSource.replace('await import("/vendor/transformers.min.js")', "__stubTransformers");
  assert.notEqual(patched, workerSource, "vendor import specifier not found in stt-worker.js");

  const fakeSelf = {
    postMessage: (message) => posted.push(message),
    addEventListener: (type, handler) => {
      handlers[type] = handler;
    },
    ...(withLocation ? { location: { href: `${ORIGIN}/workers/stt-worker.js` } } : {}),
  };
  const quietConsole = { log() {}, warn() {}, error() {}, info() {}, debug() {} };

  new Function("self", "caches", "fetch", "console", "__stubTransformers", patched)(
    fakeSelf,
    caches,
    fetchStub,
    quietConsole,
    stubTransformers,
  );

  const dispatch = (data) => handlers.message({ data });

  const settle = async () => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (posted.some((m) => m.type === "LOAD_STATUS" && m.payload.status !== "loading")) return;
      if (posted.some((m) => m.type === "MODEL_LOADED") && !posted.some((m) => m.type === "INITIALIZED")) return;
    }
  };

  const waitFor = async (predicate) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const found = posted.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`message not posted: ${posted.map((m) => m.type).join(",")}`);
  };

  return {
    posted,
    fetchCalls,
    pipelineCalls,
    transcribeCalls,
    caches,
    stubTransformers,
    dispatch,
    settle,
    waitFor,
    disposeCount: () => disposeCount,
  };
}

async function initialize(worker) {
  await worker.dispatch({ type: "INITIALIZE", id: "init" });
  const loaded = await worker.waitFor((m) => m.type === "MODEL_LOADED");
  return loaded.payload;
}

test("stt worker: loads the pinned model from /models/ with remote resolution disabled", async () => {
  const worker = startWorker();
  const payload = await initialize(worker);

  assert.equal(payload.success, true);
  assert.equal(payload.model, sttTier.modelId);
  assert.equal(payload.revision, sttTier.revision.slice(0, 8));

  const env = worker.stubTransformers.env;
  assert.equal(env.allowLocalModels, true, "local models must be allowed");
  assert.equal(env.allowRemoteModels, false, "remote resolution must be disabled");
  assert.equal(env.useBrowserCache, false, "the service worker owns model caching");
  assert.equal(env.localModelPath, "/models/");

  assert.equal(worker.pipelineCalls.length, 1);
  assert.equal(worker.pipelineCalls[0].task, "automatic-speech-recognition");
  assert.equal(worker.pipelineCalls[0].modelId, sttTier.modelId);
  assert.equal(worker.pipelineCalls[0].options.quantized, true);

  const ready = worker.posted.find((m) => m.type === "LOAD_STATUS" && m.payload.status === "ready");
  assert.ok(ready, "the ready status must follow the load, never precede it");
  assert.ok(
    worker.posted.indexOf(ready) > worker.posted.findIndex((m) => m.type === "MODEL_LOADED"),
    "ready must be posted after MODEL_LOADED",
  );
});

test("stt worker: preflights all seven files and never contacts a remote host", async () => {
  const worker = startWorker();
  await initialize(worker);

  const probed = worker.fetchCalls.map((call) => call.url);
  assert.equal(probed.length, sttTier.files.length);
  for (const file of sttTier.files) {
    assert.ok(probed.includes(`${MODEL_BASE}${file.path}`), `${file.path} was not probed`);
  }
  assert.equal(worker.fetchCalls.every((call) => call.method === "HEAD"), true);
  assert.equal(
    worker.fetchCalls.some((call) => /huggingface\.co|cdn\.jsdelivr|https?:\/\/(?!localhost)/.test(call.url)),
    false,
    "no request may leave the origin",
  );
});

test("stt worker: a missing file reports MODEL_NOT_INSTALLED and never starts the pipeline", async () => {
  const worker = startWorker({
    head: (url) => (url.endsWith("onnx/encoder_model_quantized.onnx") ? makeResponse(404) : makeResponse(200, FILE_SIZES[url])),
  });
  const payload = await initialize(worker);

  assert.equal(payload.success, false);
  assert.equal(payload.code, "MODEL_NOT_INSTALLED");
  assert.match(payload.error, /npm run models:fetch -- --tier stt-lite/);
  assert.equal(worker.pipelineCalls.length, 0, "a missing model must not reach the pipeline");

  const status = worker.posted.find((m) => m.type === "LOAD_STATUS" && m.payload.status === "error");
  assert.equal(status.payload.code, "MODEL_NOT_INSTALLED");
});

test("stt worker: an unreachable probe is MODEL_PROBE_FAILED, not 'not installed'", async () => {
  const worker = startWorker({
    head: () => {
      throw new Error("network down");
    },
  });
  const payload = await initialize(worker);

  assert.equal(payload.code, "MODEL_PROBE_FAILED");
  assert.notEqual(payload.code, "MODEL_NOT_INSTALLED");
  assert.match(payload.error, /offline|could not check/i);
});

test("stt worker: a file whose declared length disagrees with the manifest is MODEL_CORRUPT", async () => {
  const worker = startWorker({
    head: (url) => makeResponse(200, url.endsWith("decoder_model_merged_quantized.onnx") ? 128 : FILE_SIZES[url]),
  });
  const payload = await initialize(worker);

  assert.equal(payload.code, "MODEL_CORRUPT");
  assert.match(payload.error, /incomplete/);
  assert.equal(worker.pipelineCalls.length, 0);
});

test("stt worker: with the weights cached, an offline device still loads the model", async () => {
  const worker = startWorker({
    cachedAll: true,
    head: () => {
      throw new Error("network down");
    },
  });
  const payload = await initialize(worker);

  assert.equal(payload.success, true, "cached weights must load without a network");
  assert.equal(
    worker.fetchCalls.length,
    0,
    "the revision-keyed cache answers every probe, so no request is needed at all",
  );

  await worker.dispatch({
    type: "PROCESS_AUDIO",
    id: "audio-1",
    payload: { audioData: new Float32Array(16000), config: { sampleRate: 16000 } },
  });
  const result = await worker.waitFor((m) => m.type === "RESULT" && m.id === "audio-1");
  assert.equal(result.payload.text, "hello world");
});

test("stt worker: a load failure is reported per request and recovered by retrying", async () => {
  let installed = false;
  const worker = startWorker({
    head: (url) => (installed ? makeResponse(200, FILE_SIZES[url]) : makeResponse(404)),
  });

  const failed = await initialize(worker);
  assert.equal(failed.code, "MODEL_NOT_INSTALLED");

  // Transcription asked before the model exists must fail with the same reason,
  // not with an empty transcript.
  await worker.dispatch({
    type: "PROCESS_AUDIO",
    id: "audio-before",
    payload: { audioData: new Float32Array(320), config: { sampleRate: 16000 } },
  });
  const failure = await worker.waitFor((m) => m.type === "ERROR" && m.id === "audio-before");
  assert.equal(failure.payload.code, "MODEL_NOT_INSTALLED");
  assert.notEqual(failure.payload.code, "TRANSCRIPTION_FAILED");

  installed = true;
  worker.posted.length = 0;
  const recovered = await initialize(worker);
  assert.equal(recovered.success, true, "retrying after installing must load the model");

  await worker.dispatch({
    type: "PROCESS_AUDIO",
    id: "audio-after",
    payload: { audioData: new Float32Array(320), config: { sampleRate: 16000 }, options: { language: "en" } },
  });
  const result = await worker.waitFor((m) => m.type === "RESULT" && m.id === "audio-after");
  assert.equal(result.payload.text, "hello world");
  assert.equal(result.payload.engine, "whisper");
});

test("stt worker: a pipeline failure reports MODEL_LOAD_FAILED and is retryable", async () => {
  const worker = startWorker({ pipelineFails: true });
  const payload = await initialize(worker);

  assert.equal(payload.success, false);
  assert.equal(payload.code, "MODEL_LOAD_FAILED");

  // The failure must not leave a half-built pipeline behind.
  const status = await (async () => {
    worker.posted.length = 0;
    await worker.dispatch({ type: "GET_STATUS", id: "status-1" });
    return worker.waitFor((m) => m.type === "STATUS" && m.id === "status-1");
  })();
  assert.equal(status.payload.isLoaded, false);
  assert.equal(status.payload.error !== null, true);
});

test("stt worker: concurrent INITIALIZE requests share one pipeline", async () => {
  const worker = startWorker();
  await worker.dispatch({ type: "INITIALIZE", id: "one" });
  await worker.dispatch({ type: "INITIALIZE", id: "two" });
  await worker.waitFor((m) => m.type === "MODEL_LOADED");
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(worker.pipelineCalls.length, 1, "a second INITIALIZE must join the in-flight load");
  assert.equal(worker.posted.filter((m) => m.type === "MODEL_LOADED").length, 1);
});

test("stt worker: UNLOAD disposes the pipeline and a later INITIALIZE loads again", async () => {
  const worker = startWorker();
  await initialize(worker);

  await worker.dispatch({ type: "UNLOAD", id: "unload" });
  const unloaded = await worker.waitFor((m) => m.type === "UNLOADED");
  assert.equal(unloaded.payload.success, true);
  assert.equal(worker.disposeCount(), 1, "the ONNX session must be disposed, not leaked");

  worker.posted.length = 0;
  await worker.dispatch({ type: "GET_STATUS", id: "status-1" });
  const status = await worker.waitFor((m) => m.type === "STATUS");
  assert.equal(status.payload.isLoaded, false);

  const reloaded = await initialize(worker);
  assert.equal(reloaded.success, true);
  assert.equal(worker.pipelineCalls.length, 2);
});

test("stt worker: the English-only checkpoint is never handed a language option", async () => {
  const worker = startWorker();
  await initialize(worker);
  await worker.dispatch({
    type: "PROCESS_AUDIO",
    id: "audio-en",
    payload: {
      audioData: new Float32Array(640),
      config: { sampleRate: 16000 },
      options: { language: "en", task: "transcribe" },
    },
  });
  await worker.waitFor((m) => m.type === "RESULT" && m.id === "audio-en");

  assert.equal(worker.transcribeCalls.length, 1);
  assert.equal("language" in worker.transcribeCalls[0].opts, false);
  assert.equal("task" in worker.transcribeCalls[0].opts, false);
});

test("stt worker: without a worker location (Node harness) the preflight is skipped", async () => {
  const worker = startWorker({ withLocation: false });
  const payload = await initialize(worker);

  assert.equal(payload.success, true);
  assert.equal(worker.fetchCalls.length, 0, "there is nothing to protect without Cache Storage");
});
