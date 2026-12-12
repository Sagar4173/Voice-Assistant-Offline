import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const {
  STT_MODEL_CACHE,
  STT_MODEL_CACHE_PREFIX,
  STT_MODEL_REVISION,
  STT_INSTALL_COMMAND,
  describeSttModelFailure,
  readSttModelUsage,
  removeSttModel,
} = load("utils/sttModel.js");

const STT_URL = "http://localhost/models/Xenova/whisper-tiny.en/config.json";
const STALE_STT_CACHE = `${STT_MODEL_CACHE_PREFIX}00000000`;
const LLM_CACHE = "voice-assistant-models-311454e8";
const STATIC_CACHE = "voice-assistant-v1.0.2-static";

function response(length) {
  return { headers: { get: (name) => (name.toLowerCase() === "content-length" ? String(length) : null) } };
}

function fakeCacheStorage(entriesByName) {
  const stores = new Map(Object.entries(entriesByName).map(([name, entries]) => [name, new Map(entries)]));
  const makeCache = (store) => ({
    async keys() {
      return [...store.keys()].map((url) => ({ url }));
    },
    async match(request) {
      return store.get(typeof request === "string" ? request : request.url);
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
    async delete(name) {
      return stores.delete(name);
    },
  };
}

test("speech model: the cache name is derived from the pinned revision", () => {
  assert.equal(STT_MODEL_REVISION, "79fb389fc764e7c395bd330e9531d9d32ada7049");
  assert.equal(STT_MODEL_CACHE, `${STT_MODEL_CACHE_PREFIX}79fb389f`);
  assert.equal(STT_MODEL_CACHE.startsWith("voice-assistant-models-"), false);
  assert.equal(STT_INSTALL_COMMAND, "npm run models:fetch -- --tier stt-lite");
});

test("speech model: usage reports only speech caches, with declared sizes", async () => {
  const store = fakeCacheStorage({
    [LLM_CACHE]: [["http://localhost/models/Xenova/flan-t5-small/config.json", response(1532)]],
    [STATIC_CACHE]: [["/index.html", response(100)]],
    [STT_MODEL_CACHE]: [[STT_URL, response(2202)]],
    [STALE_STT_CACHE]: [[STT_URL, response(1000)]],
  });

  const usage = await readSttModelUsage(store);

  assert.equal(usage.length, 2, "the text model and the app shell are not speech caches");
  const current = usage.find((row) => row.cacheName === STT_MODEL_CACHE);
  const stale = usage.find((row) => row.cacheName === STALE_STT_CACHE);
  assert.deepEqual(current, { cacheName: STT_MODEL_CACHE, entries: 1, bytes: 2202, stale: false });
  assert.equal(stale.stale, true);
  assert.equal(usage[0].cacheName, STT_MODEL_CACHE, "the current revision is listed first");
});

test("speech model: removal deletes every speech cache and nothing else", async () => {
  const store = fakeCacheStorage({
    [LLM_CACHE]: [["http://localhost/models/Xenova/flan-t5-small/config.json", response(1532)]],
    [STATIC_CACHE]: [["/index.html", response(100)]],
    [STT_MODEL_CACHE]: [[STT_URL, response(2202)]],
    [STALE_STT_CACHE]: [[STT_URL, response(1000)]],
  });

  const result = await removeSttModel(store);

  assert.deepEqual(result.removedCaches.sort(), [STALE_STT_CACHE, STT_MODEL_CACHE].sort());
  assert.equal(result.bytes, 3202);
  assert.equal(store.stores.has(STT_MODEL_CACHE), false);
  assert.equal(store.stores.has(STALE_STT_CACHE), false);
  assert.equal(store.stores.has(LLM_CACHE), true, "the text model must survive");
  assert.equal(store.stores.has(STATIC_CACHE), true, "the app shell must survive");
});

test("speech model: removing twice is harmless and reports nothing removed", async () => {
  const store = fakeCacheStorage({ [STT_MODEL_CACHE]: [[STT_URL, response(2202)]] });
  const first = await removeSttModel(store);
  const second = await removeSttModel(store);

  assert.deepEqual(first.removedCaches, [STT_MODEL_CACHE]);
  assert.deepEqual(second.removedCaches, []);
  assert.deepEqual(second.bytes, null);
});

test("speech model: a browser without Cache Storage reports nothing instead of throwing", async () => {
  assert.deepEqual(await readSttModelUsage(null), []);
  assert.deepEqual(await removeSttModel(null), { removedCaches: [], bytes: null });
});

test("speech model: failure copy is actionable and never shows an internal code", () => {
  const cases = {
    MODEL_NOT_INSTALLED: /npm run models:fetch -- --tier stt-lite/,
    MODEL_CORRUPT: /--force/,
    MODEL_PROBE_FAILED: /npm run models:verify:stt/,
    MODEL_LOAD_FAILED: /failed to load/i,
  };
  for (const [code, pattern] of Object.entries(cases)) {
    const message = describeSttModelFailure(code);
    assert.match(message, pattern, code);
    assert.equal(message.includes(code), false, `${code} leaked into the message`);
  }
  assert.equal(describeSttModelFailure("SOMETHING_ELSE", "custom"), "custom");
  assert.equal(describeSttModelFailure(null), "The speech model could not be loaded.");
});
