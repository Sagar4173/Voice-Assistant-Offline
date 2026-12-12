import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.join(import.meta.dirname, "..");
const swSource = fs.readFileSync(path.join(repoRoot, "public", "sw.js"), "utf8");
const workerSource = fs.readFileSync(
  path.join(repoRoot, "public", "workers", "llm-worker.js"),
  "utf8",
);
const manifest = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "models", "manifest.json"), "utf8"),
);
const LITE_REVISION = manifest.tiers.find((tier) => tier.installable).revision;

const ORIGIN = "http://localhost";
const MODEL_CACHE_PREFIX = "voice-assistant-models-";
const MODEL_CACHE = `${MODEL_CACHE_PREFIX}${LITE_REVISION.slice(0, 8)}`;
const STALE_MODEL_CACHE = `${MODEL_CACHE_PREFIX}00000000`;
const STATIC_CACHE = "voice-assistant-v1.0.2-static";
const DYNAMIC_CACHE = "voice-assistant-v1.0.2-dynamic";
const MODEL_URL = `${ORIGIN}/models/Xenova/flan-t5-small/config.json`;

function keyOf(request) {
  return typeof request === "string" ? request : request.url;
}

function makeResponse(body = "ok", init = {}) {
  const status = init.status ?? 200;
  return {
    status,
    ok: status >= 200 && status < 300,
    type: init.type ?? "basic",
    body,
    headers: { get: () => null },
    clone() {
      return makeResponse(body, init);
    },
  };
}

/**
 * Loads the real service worker script with fake Cache Storage and fetch, and
 * exposes its event handlers so tests can drive install/activate/fetch/message.
 */
function startServiceWorker({ initialCaches = {}, offline = false } = {}) {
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
    return makeResponse(`body:${url}`);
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

  return { caches, stores, fetchCalls, dispatch };
}

function requestFor(url, method = "GET") {
  return { url, method };
}

test("service worker: install pre-caches app shell only, never model weights", async () => {
  const sw = startServiceWorker();
  await sw.dispatch("install", {});

  assert.ok(sw.fetchCalls.length > 0, "install must pre-cache the app shell");
  assert.equal(
    sw.fetchCalls.some((url) => url.includes("/models/")),
    false,
    "installing the service worker must not download model weights",
  );

  const staticEntries = [...sw.stores.get(STATIC_CACHE).keys()];
  assert.ok(staticEntries.includes("/workers/llm-worker.js"));
  assert.equal(
    staticEntries.some((url) => url.includes(".onnx") || url.includes("/models/")),
    false,
  );
  assert.equal(sw.stores.has(MODEL_CACHE), false, "the model cache is created on first model request");
});

test("service worker: activation keeps the model cache and the current versioned caches", async () => {
  const sw = startServiceWorker({
    initialCaches: {
      "voice-assistant-v1.0.1-static": [["/old", makeResponse()]],
      "voice-assistant-v1.0.1-dynamic": [["/old2", makeResponse()]],
      [STATIC_CACHE]: [["/", makeResponse()]],
      [DYNAMIC_CACHE]: [["/dynamic", makeResponse()]],
      [MODEL_CACHE]: [[MODEL_URL, makeResponse("weights")]],
    },
  });

  await sw.dispatch("activate", {});
  const names = [...sw.stores.keys()].sort();

  assert.deepEqual(names, [DYNAMIC_CACHE, MODEL_CACHE, STATIC_CACHE].sort());
  assert.equal(
    sw.stores.get(MODEL_CACHE).get(MODEL_URL).body,
    "weights",
    "an update must not throw away 93 MiB of installed weights",
  );
});

test("service worker: the model cache is keyed by the pinned model revision", () => {
  const swRule = /const MODEL_REVISION = "([0-9a-f]+)"/.exec(swSource);
  assert.ok(swRule, "public/sw.js must pin MODEL_REVISION");
  assert.equal(
    LITE_REVISION.startsWith(swRule[1]),
    true,
    `sw.js pins ${swRule[1]} but models/manifest.json says ${LITE_REVISION}`,
  );
  assert.ok(
    swSource.includes("const MODEL_CACHE = `${MODEL_CACHE_PREFIX}${MODEL_REVISION}`"),
    "the model cache name must be built from the revision",
  );

  const workerRule = /const MODEL_REVISION = "([0-9a-f]+)"/.exec(workerSource);
  assert.ok(workerRule, "public/workers/llm-worker.js must pin MODEL_REVISION");
  assert.equal(
    workerRule[1],
    swRule[1],
    "the worker and the service worker must agree on the cache key",
  );
  assert.ok(
    workerSource.includes("const MODEL_CACHE = `voice-assistant-models-${MODEL_REVISION}`"),
    "the worker must build the same cache name",
  );
});

test("service worker: activation retires a model cache from an older revision", async () => {
  const sw = startServiceWorker({
    initialCaches: {
      [STATIC_CACHE]: [["/", makeResponse()]],
      [STALE_MODEL_CACHE]: [[MODEL_URL, makeResponse("old weights")]],
      [MODEL_CACHE]: [[MODEL_URL, makeResponse("weights")]],
    },
  });

  await sw.dispatch("activate", {});

  assert.equal(
    sw.stores.has(STALE_MODEL_CACHE),
    false,
    "weights cached for an older model revision must not survive an update",
  );
  assert.equal(sw.stores.has(MODEL_CACHE), true, "the current weights stay installed");
});

test("service worker: installed model files are served from the model cache", async () => {
  const sw = startServiceWorker();
  const request = requestFor(MODEL_URL);

  await sw.dispatch("fetch", { request });

  assert.ok(
    sw.fetchCalls.includes(MODEL_URL),
    "the first request goes to the network (the file is served from /models/)",
  );
  assert.ok(sw.stores.has(MODEL_CACHE), "model files belong in the dedicated cache");
  assert.equal(
    [...sw.stores.get(MODEL_CACHE).keys()].includes(MODEL_URL),
    true,
    "the response must be cached in the model cache",
  );
  assert.equal(
    [...(sw.stores.get(STATIC_CACHE)?.keys() ?? [])].includes(MODEL_URL),
    false,
    "model files must not land in the everyday static cache",
  );
});

test("service worker: a cached model file is served without touching the network", async () => {
  const sw = startServiceWorker({ initialCaches: { [MODEL_CACHE]: [[MODEL_URL, makeResponse("weights")]] } });
  const before = sw.fetchCalls.length;

  const response = await sw.dispatch("fetch", { request: requestFor(MODEL_URL) });
  assert.equal(sw.fetchCalls.length, before, "offline-safe: no network call for a cached model file");
  assert.equal((await response).body, "weights");
});

test("service worker: CLEAR_CACHE keeps the model cache unless models are included", async () => {
  const sw = startServiceWorker({
    initialCaches: {
      [STATIC_CACHE]: [["/", makeResponse()]],
      [MODEL_CACHE]: [[MODEL_URL, makeResponse("weights")]],
    },
  });

  const port = { messages: [], postMessage(message) { this.messages.push(message); } };
  await sw.dispatch("message", { data: { type: "CLEAR_CACHE" }, ports: [port] });

  assert.ok(sw.stores.has(MODEL_CACHE), "ordinary cache clearing must preserve installed weights");  assert.equal(sw.stores.has(STATIC_CACHE), false);
  assert.equal(port.messages[0].success, true);

  await sw.dispatch("message", {
    data: { type: "CLEAR_CACHE", payload: { includeModels: true } },
    ports: [port],
  });
  assert.equal(sw.stores.has(MODEL_CACHE), false, "explicit model clearing removes the weights");
});

test("service worker: an offline request for an uncached model file fails instead of hanging", async () => {
  const sw = startServiceWorker({ offline: true });
  await assert.rejects(sw.dispatch("fetch", { request: requestFor(MODEL_URL) }));
  assert.equal(
    [...(sw.stores.get(MODEL_CACHE)?.keys() ?? [])].length,
    0,
    "a failed model request must not be cached",
  );
});

test("service worker: a HEAD model probe is answered from the model cache while offline", async () => {
  const sw = startServiceWorker({
    offline: true,
    initialCaches: { [MODEL_CACHE]: [[MODEL_URL, makeResponse("weights")]] },
  });

  const response = await sw.dispatch("fetch", { request: requestFor(MODEL_URL, "HEAD") });

  assert.equal(response.status, 200, "an installed model must be found while offline");
  assert.equal(sw.fetchCalls.length, 0, "the probe must not touch the network");
});

test("service worker: a HEAD probe that cannot be answered is 503, never 404", async () => {
  const sw = startServiceWorker({ offline: true });

  const response = await sw.dispatch("fetch", { request: requestFor(MODEL_URL, "HEAD") });

  assert.equal(
    response.status,
    503,
    "an unreachable network means 'could not check', not 'missing'",
  );
});

test("service worker: an online HEAD probe passes the network status through", async () => {
  const sw = startServiceWorker();

  const response = await sw.dispatch("fetch", { request: requestFor(MODEL_URL, "HEAD") });

  assert.equal(response.status, 200);
  assert.deepEqual(sw.fetchCalls, [MODEL_URL], "the network is asked once, not cached from a HEAD");
});

test("service worker: model probes never open the Transformers.js browser cache", async () => {
  const sw = startServiceWorker({ offline: true });

  await sw.dispatch("fetch", { request: requestFor(MODEL_URL, "HEAD") });
  await sw.dispatch("activate", {});

  assert.equal(sw.stores.has("transformers-cache"), false, "the service worker owns model caching");
});
