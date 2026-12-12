import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.join(import.meta.dirname, "..");
const swSource = fs.readFileSync(path.join(repoRoot, "public", "sw.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "models", "manifest.json"), "utf8"));

const ORIGIN = "http://localhost";
const liteTier = manifest.tiers.find((tier) => tier.tier === "lite");
const sttTier = manifest.tiers.find((tier) => tier.tier === "stt-lite");

const LLM_CACHE = `voice-assistant-models-${liteTier.revision.slice(0, 8)}`;
const STT_CACHE = `voice-assistant-stt-models-${sttTier.revision.slice(0, 8)}`;
const STALE_LLM_CACHE = "voice-assistant-models-00000000";
const STALE_STT_CACHE = "voice-assistant-stt-models-00000000";
const STATIC_CACHE = "voice-assistant-v1.0.2-static";
const DYNAMIC_CACHE = "voice-assistant-v1.0.2-dynamic";

const LLM_URL = `${ORIGIN}/models/${liteTier.modelId}/config.json`;
const STT_URL = `${ORIGIN}/models/${sttTier.modelId}/onnx/encoder_model_quantized.onnx`;

function keyOf(request) {
  return typeof request === "string" ? request : request.url;
}

function makeResponse(body = "ok", init = {}) {
  const status = init.status ?? 200;
  const headers = init.headers ?? {};
  return {
    status,
    ok: status >= 200 && status < 300,
    type: init.type ?? "basic",
    body,
    headers: {
      get(name) {
        const found = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
        return found === undefined ? null : String(headers[found]);
      },
    },
    clone() {
      return makeResponse(body, init);
    },
  };
}

function startServiceWorker({ initialCaches = {}, offline = false, networkStatus = 200 } = {}) {
  const stores = new Map();
  for (const [name, entries] of Object.entries(initialCaches)) {
    stores.set(name, new Map(entries));
  }

  const makeCache = (store) => ({
    async match(request) {
      return store.get(keyOf(request));
    },
    async put(request, response) {
      store.set(keyOf(request), response);
    },
    async addAll(requests) {
      for (const request of requests) store.set(keyOf(request), makeResponse());
    },
    async add(request) {
      store.set(keyOf(request), makeResponse());
    },
    async keys() {
      return [...store.keys()];
    },
  });

  const caches = {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      return makeCache(stores.get(name));
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
    async match(request) {
      for (const store of stores.values()) {
        const hit = store.get(keyOf(request));
        if (hit) return hit;
      }
      return undefined;
    },
  };

  const fetchCalls = [];
  const fetchStub = async (input) => {
    const url = keyOf(input);
    fetchCalls.push(url);
    if (offline) throw new Error("offline");
    return makeResponse(`body:${url}`, { status: networkStatus });
  };

  const handlers = {};
  const fakeSelf = {
    listeners: handlers,
    addEventListener(type, handler) {
      (handlers[type] ??= []).push(handler);
    },
    clients: { claim() {}, openWindow() {} },
    skipWaiting() {},
    location: { origin: ORIGIN },
  };

  const quietConsole = { log() {}, warn() {}, error() {}, info() {}, debug() {} };
  new Function("self", "caches", "fetch", "console", "Response", swSource)(
    fakeSelf,
    caches,
    fetchStub,
    quietConsole,
    makeResponse,
  );

  const dispatch = async (type, event) => {
    let waited;
    const eventWithWait = {
      ...event,
      waitUntil(promise) {
        waited = promise;
      },
      respondWith(promise) {
        waited = promise;
      },
    };
    for (const handler of handlers[type] ?? []) handler(eventWithWait);
    return waited;
  };

  const cacheNames = () => [...stores.keys()].sort();

  return { caches, stores, fetchCalls, dispatch, cacheNames };
}

function requestFor(url, method = "GET") {
  return { url, method };
}

test("service worker: the two model caches carry independent, revision-derived names", () => {
  assert.match(swSource, new RegExp(`const MODEL_REVISION = "${liteTier.revision.slice(0, 8)}";`));
  assert.match(swSource, new RegExp(`const STT_MODEL_REVISION = "${sttTier.revision.slice(0, 8)}";`));
  assert.match(swSource, /const MODEL_CACHE_PREFIX = "voice-assistant-models-";/);
  assert.match(swSource, /const STT_MODEL_CACHE_PREFIX = "voice-assistant-stt-models-";/);
  // The speech prefix must not be swallowed by the text prefix, or "remove model"
  // in the text panel would delete the speech weights too.
  assert.equal(STT_CACHE.startsWith("voice-assistant-models-"), false);
});

test("service worker: activation keeps both installed models and retires stale revisions", async () => {
  const sw = startServiceWorker({
    initialCaches: {
      [STATIC_CACHE]: [],
      [DYNAMIC_CACHE]: [],
      [LLM_CACHE]: [],
      [STT_CACHE]: [],
      [STALE_LLM_CACHE]: [],
      [STALE_STT_CACHE]: [],
    },
  });
  await sw.dispatch("activate", {});

  assert.deepEqual(sw.cacheNames(), [DYNAMIC_CACHE, LLM_CACHE, STATIC_CACHE, STT_CACHE].sort());
});

test("service worker: a stale speech revision is retired without touching the text model", async () => {
  const sw = startServiceWorker({
    initialCaches: {
      [STATIC_CACHE]: [],
      [DYNAMIC_CACHE]: [],
      [LLM_CACHE]: [[LLM_URL, makeResponse("weights")]],
      [STALE_STT_CACHE]: [[STT_URL, makeResponse("old weights")]],
    },
  });
  await sw.dispatch("activate", {});

  assert.equal(sw.stores.has(STALE_STT_CACHE), false, "stale speech weights must be retired");
  assert.equal(sw.stores.has(LLM_CACHE), true, "the text model must survive a speech-model change");
  assert.ok(sw.stores.get(LLM_CACHE).has(LLM_URL));
});

test("service worker: a stale text revision is retired without touching the speech model", async () => {
  const sw = startServiceWorker({
    initialCaches: {
      [STATIC_CACHE]: [],
      [DYNAMIC_CACHE]: [],
      [STT_CACHE]: [[STT_URL, makeResponse("speech weights")]],
      [STALE_LLM_CACHE]: [[LLM_URL, makeResponse("old weights")]],
    },
  });
  await sw.dispatch("activate", {});

  assert.equal(sw.stores.has(STALE_LLM_CACHE), false);
  assert.equal(sw.stores.has(STT_CACHE), true, "the speech model must survive a text-model change");
  assert.ok(sw.stores.get(STT_CACHE).has(STT_URL));
});

test("service worker: a HEAD probe is answered from the speech cache while offline", async () => {
  const sw = startServiceWorker({
    offline: true,
    initialCaches: {
      [STT_CACHE]: [[STT_URL, makeResponse("weights", { headers: { "Content-Length": 30727382 } })]],
    },
  });
  const response = await sw.dispatch("fetch", {
    request: requestFor(STT_URL, "HEAD"),
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Length"), "30727382", "the probe must expose the real length");
  assert.equal(sw.fetchCalls.length, 0, "an installed speech model is found without the network");
});

test("service worker: speech files cached for the text model never count as installed speech", async () => {
  const sw = startServiceWorker({
    offline: true,
    initialCaches: {
      // Same URL in the wrong cache: the isolation guarantee under test.
      [LLM_CACHE]: [[STT_URL, makeResponse("misplaced")]],
    },
  });
  const response = await sw.dispatch("fetch", { request: requestFor(STT_URL, "HEAD") });

  assert.equal(response.status, 503, "a probe that cannot be answered must not claim the model is present");
  assert.notEqual(response.status, 404, "and must not claim it is missing either");
});

test("service worker: an offline probe for an uncached model answers 503, never 404", async () => {
  const sw = startServiceWorker({ offline: true });
  const response = await sw.dispatch("fetch", { request: requestFor(STT_URL, "HEAD") });
  assert.equal(response.status, 503);
});

test("service worker: a real 404 passes through so the worker can report 'not installed'", async () => {
  const sw = startServiceWorker({ networkStatus: 404 });
  const response = await sw.dispatch("fetch", { request: requestFor(STT_URL, "HEAD") });
  assert.equal(response.status, 404);
});

test("service worker: each model's files are stored only in its own cache", async () => {
  const sw = startServiceWorker();
  await sw.dispatch("fetch", { request: requestFor(STT_URL, "GET") });
  await sw.dispatch("fetch", { request: requestFor(LLM_URL, "GET") });

  assert.ok(sw.stores.get(STT_CACHE).has(STT_URL), "speech weights belong in the speech cache");
  assert.equal(sw.stores.get(STT_CACHE).has(LLM_URL), false);
  assert.ok(sw.stores.get(LLM_CACHE).has(LLM_URL), "text weights belong in the text cache");
  assert.equal(sw.stores.get(LLM_CACHE).has(STT_URL), false);
});

test("service worker: a served speech file is served from cache next time, offline", async () => {
  const sw = startServiceWorker();
  await sw.dispatch("fetch", { request: requestFor(STT_URL, "GET") });

  const offlineSw = startServiceWorker({
    offline: true,
    initialCaches: { [STT_CACHE]: [...sw.stores.get(STT_CACHE).entries()] },
  });
  const response = await offlineSw.dispatch("fetch", { request: requestFor(STT_URL, "GET") });

  assert.equal(response.body, `body:${STT_URL}`);
  assert.equal(offlineSw.fetchCalls.length, 0);
});

test("service worker: clearing page caches keeps both models; includeModels drops both", async () => {
  const sw = startServiceWorker({
    initialCaches: {
      [STATIC_CACHE]: [],
      [DYNAMIC_CACHE]: [],
      [LLM_CACHE]: [[LLM_URL, makeResponse()]],
      [STT_CACHE]: [[STT_URL, makeResponse()]],
    },
  });

  const ports = [{ postMessage() {} }];
  await sw.dispatch("message", { data: { type: "CLEAR_CACHE", payload: {} }, ports });
  assert.equal(sw.stores.has(LLM_CACHE), true);
  assert.equal(sw.stores.has(STT_CACHE), true);
  assert.equal(sw.stores.has(DYNAMIC_CACHE), false, "ordinary clearing still drops page caches");

  await sw.dispatch("message", { data: { type: "CLEAR_CACHE", payload: { includeModels: true } }, ports });
  assert.equal(sw.stores.has(LLM_CACHE), false);
  assert.equal(sw.stores.has(STT_CACHE), false);
});
