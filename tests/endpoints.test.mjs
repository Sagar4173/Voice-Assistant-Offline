import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { load, makeRes, makeReq, jsonReq, sseResponse, jsonResponse, parseSse } from "./helpers.mjs";

const chatHandler = load("pages/api/chat.js").default;
const streamHandler = load("pages/api/chat-stream.js").default;
const healthHandler = load("pages/api/health.js").default;
const { resetRateLimitState } = load("lib/api/rateLimit.js");
const { createUpstreamGuard, requestGemini } = load("lib/api/gemini.js");

const ENV_KEYS = [
  "GEMINI_API_KEY",
  "GEMINI_TIMEOUT_MS",
  "GEMINI_STREAM_IDLE_TIMEOUT_MS",
  "GEMINI_STREAM_MAX_MS",
  "RATE_LIMIT_MAX_REQUESTS",
  "RATE_LIMIT_MAX_CONCURRENT",
  "RATE_LIMIT_DAILY_MAX",
  "RATE_LIMIT_WINDOW_MS",
  "TRUST_PROXY",
  "APP_ORIGIN",
  "API_ALLOW_NON_BROWSER",
];

let savedEnv;
let fetchCalls;
let fetchStub;
const nativeFetch = globalThis.fetch;

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.GEMINI_API_KEY = "test-key";
  fetchCalls = 0;
  fetchStub = async () => jsonResponse(200, { ok: true });
  globalThis.fetch = (...args) => {
    fetchCalls += 1;
    return fetchStub(...args);
  };
  resetRateLimitState();
});

afterEach(() => {
  globalThis.fetch = nativeFetch;
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  resetRateLimitState();
});

const originHeaders = { host: "localhost:3000", origin: "http://localhost:3000" };

function chatRequest(payload, headers = originHeaders) {
  return jsonReq(payload, { headers });
}

function geminiTextResponse(text) {
  return jsonResponse(200, { candidates: [{ content: { parts: [{ text }] } }] });
}

/* ---------------------------------------------------------------- *
 * /api/chat
 * ---------------------------------------------------------------- */

test("chat: non-POST is 405 with Allow and the standard envelope", async () => {
  const res = makeRes();
  await chatHandler(makeReq({ method: "GET", headers: {} }), res);

  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.allow, "POST");
  assert.equal(res.body.errorCode, "METHOD_NOT_ALLOWED");
  assert.equal(res.body.code, 405);
  assert.ok(res.body.requestId);
  assert.equal(res.headers["x-request-id"], res.body.requestId);
});

test("chat: a cross-site Origin is rejected with 403", async () => {
  const res = makeRes();
  await chatHandler(
    chatRequest({ message: "hi" }, { host: "localhost:3000", origin: "https://evil.example" }),
    res,
  );
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.errorCode, "FORBIDDEN_ORIGIN");
  assert.equal(fetchCalls, 0);
});

test("chat: a non-JSON content type is 415", async () => {
  const res = makeRes();
  const req = makeReq({
    headers: { ...originHeaders, "content-type": "text/plain" },
    chunks: ["hello"],
  });
  await chatHandler(req, res);
  assert.equal(res.statusCode, 415);
  assert.equal(res.body.errorCode, "UNSUPPORTED_MEDIA_TYPE");
});

test("chat: malformed JSON is 400 INVALID_JSON", async () => {
  const res = makeRes();
  const req = makeReq({
    headers: { ...originHeaders, "content-type": "application/json" },
    chunks: ["{not json"],
  });
  await chatHandler(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.errorCode, "INVALID_JSON");
});

test("chat: an oversized body is 413 PAYLOAD_TOO_LARGE", async () => {
  const res = makeRes();
  const req = makeReq({
    headers: { ...originHeaders, "content-type": "application/json" },
    chunks: [JSON.stringify({ message: "a".repeat(200_000) })],
  });
  await chatHandler(req, res);
  assert.equal(res.statusCode, 413);
  assert.equal(res.body.errorCode, "PAYLOAD_TOO_LARGE");
  assert.equal(fetchCalls, 0);
});

test("chat: validation failures use the same envelope", async () => {
  const res = makeRes();
  await chatHandler(chatRequest({ message: "   " }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.errorCode, "INVALID_MESSAGE");
  assert.equal(res.body.error, "Invalid request");
  assert.ok(res.body.message);
  assert.ok(res.body.requestId);
  assert.equal(fetchCalls, 0);
});

test("chat: a missing API key is 500 AI_CONFIG_MISSING without leaking config values", async () => {
  delete process.env.GEMINI_API_KEY;
  const res = makeRes();
  await chatHandler(chatRequest({ message: "hi" }), res);

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.errorCode, "AI_CONFIG_MISSING");
  assert.doesNotMatch(JSON.stringify(res.body), /test-key/);
  assert.equal(fetchCalls, 0);
});

test("chat: a valid request returns the assistant text", async () => {
  fetchStub = async () => geminiTextResponse("  Hello there  ");
  const res = makeRes();
  await chatHandler(chatRequest({ message: "hi" }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.message, "Hello there");
  assert.equal(typeof res.body.timestamp, "number");
  assert.equal(typeof res.body.id, "string");
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(fetchCalls, 1);
});

test("chat: upstream auth failures are scrubbed to a fixed message", async () => {
  const leak = 'API key not valid. key=AIza-leaky-material project=secret-proj';
  fetchStub = async () => ({
    ok: false,
    status: 403,
    json: async () => ({ error: { message: leak } }),
    text: async () => leak,
  });

  const res = makeRes();
  await chatHandler(chatRequest({ message: "hi" }), res);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.errorCode, "UPSTREAM_AUTH");
  const serialised = JSON.stringify(res.body);
  assert.doesNotMatch(serialised, /AIza-leaky-material/);
  assert.doesNotMatch(serialised, /secret-proj/);
  assert.equal(fetchCalls, 1);
});

test("chat: an upstream 5xx becomes 502 without echoing upstream text", async () => {
  fetchStub = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ error: { message: "internal stack trace at /srv/app" } }),
    text: async () => "internal stack trace at /srv/app",
  });

  const res = makeRes();
  await chatHandler(chatRequest({ message: "hi" }), res);

  assert.equal(res.statusCode, 502);
  assert.equal(res.body.errorCode, "UPSTREAM_UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(res.body), /stack trace/);
  assert.equal(fetchCalls, 1);
});

test("chat: an empty upstream answer is 502 UPSTREAM_EMPTY_RESPONSE, not a 200", async () => {
  fetchStub = async () => jsonResponse(200, { candidates: [{ content: { parts: [] } }] });
  const res = makeRes();
  await chatHandler(chatRequest({ message: "hi" }), res);

  assert.equal(res.statusCode, 502);
  assert.equal(res.body.errorCode, "UPSTREAM_EMPTY_RESPONSE");
  assert.equal(fetchCalls, 1);
});

test("chat: an upstream 429 retries the fallback model once, then reports 429", async () => {
  fetchStub = async () => ({
    ok: false,
    status: 429,
    json: async () => ({ error: {} }),
    text: async () => "quota",
  });

  const res = makeRes();
  await chatHandler(chatRequest({ message: "hi" }), res);

  assert.equal(res.statusCode, 429);
  assert.equal(res.body.errorCode, "UPSTREAM_RATE_LIMITED");
  assert.equal(fetchCalls, 2, "one attempt per configured model");
});

/* ---------------------------------------------------------------- *
 * /api/chat-stream
 * ---------------------------------------------------------------- */

test("stream: a valid request emits SSE text frames then done", async () => {
  fetchStub = async () => sseResponse([
    { candidates: [{ content: { parts: [{ text: "Hel" }] } }] },
    { candidates: [{ content: { parts: [{ text: "lo" }] } }] },
  ]);

  const res = makeRes();
  await streamHandler(chatRequest({ message: "hi" }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-type"], "text/event-stream");
  assert.match(res.headers["cache-control"], /no-cache/);
  assert.ok(res.headers["x-request-id"]);

  const frames = parseSse(res.chunks);
  assert.deepEqual(frames, [{ text: "Hel" }, { text: "lo" }, { done: true }]);
  assert.equal(frames.filter((frame) => frame.text).map((frame) => frame.text).join(""), "Hello");
});

test("stream: the client contract fields are unchanged (text / done / error)", async () => {
  fetchStub = async () => sseResponse([{ candidates: [{ content: { parts: [{ text: "x" }] } }] }]);
  const res = makeRes();
  await streamHandler(chatRequest({ message: "hi" }), res);

  for (const frame of parseSse(res.chunks)) {
    const keys = Object.keys(frame);
    assert.ok(
      keys.length === 1 && ["text", "done", "error"].includes(keys[0]),
      `unexpected frame shape ${JSON.stringify(frame)}`,
    );
  }
});

test("stream: an empty upstream stream sends an error frame, not a silent empty bubble", async () => {
  fetchStub = async () => sseResponse([]);

  const res = makeRes();
  await streamHandler(chatRequest({ message: "hi" }), res);

  const frames = parseSse(res.chunks);
  const errorFrame = frames.find((frame) => frame.error);
  assert.ok(errorFrame, "expected an error frame");
  assert.equal(errorFrame.errorCode, "UPSTREAM_EMPTY_RESPONSE");
  assert.equal(frames[frames.length - 1].done, true);
  assert.equal(fetchCalls, 1, "an empty answer must not trigger a second Gemini call");
});

test("stream: upstream errors before streaming use the JSON envelope", async () => {
  fetchStub = async () => ({
    ok: false,
    status: 401,
    json: async () => ({}),
    text: async () => '{"error":{"message":"API key 123 leaked"}}',
  });

  const res = makeRes();
  await streamHandler(chatRequest({ message: "hi" }), res);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.errorCode, "UPSTREAM_AUTH");
  assert.doesNotMatch(JSON.stringify(res.body), /leaked/);
  assert.equal(res.chunks.length, 0);
});

test("stream: a request validation error is 400 before any upstream call", async () => {
  const res = makeRes();
  await streamHandler(chatRequest({ message: "" }), res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.errorCode, "INVALID_MESSAGE");
  assert.equal(fetchCalls, 0);
});

test("stream: concurrency is released after a failed request", async () => {
  process.env.RATE_LIMIT_MAX_CONCURRENT = "1";
  fetchStub = async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "" });

  const failed = makeRes();
  await streamHandler(chatRequest({ message: "one" }), failed);
  assert.equal(failed.statusCode, 502);

  const res = makeRes();
  await streamHandler(chatRequest({ message: "two" }), res);
  assert.notEqual(res.statusCode, 429, "the failed request must not keep its slot");
});

/* ---------------------------------------------------------------- *
 * Shared budget and quota
 * ---------------------------------------------------------------- */

test("rate limit: both endpoints share one per-client budget", async () => {
  process.env.RATE_LIMIT_MAX_REQUESTS = "2";
  fetchStub = async () => geminiTextResponse("ok");

  const first = makeRes();
  await chatHandler(chatRequest({ message: "a" }), first);
  assert.equal(first.statusCode, 200);

  fetchStub = async () => sseResponse([{ candidates: [{ content: { parts: [{ text: "b" }] } }] }]);
  const second = makeRes();
  await streamHandler(chatRequest({ message: "b" }), second);
  assert.equal(second.statusCode, 200);

  const third = makeRes();
  await chatHandler(chatRequest({ message: "c" }), third);
  assert.equal(third.statusCode, 429);
  assert.equal(third.body.errorCode, "RATE_LIMITED");
  assert.ok(Number(third.headers["retry-after"]) >= 1);
});

test("rate limit: the limit is checked before any Gemini traffic", async () => {
  process.env.RATE_LIMIT_MAX_REQUESTS = "1";
  fetchStub = async () => geminiTextResponse("ok");

  await chatHandler(chatRequest({ message: "a" }), makeRes());
  const callsAfterFirst = fetchCalls;

  const denied = makeRes();
  await chatHandler(chatRequest({ message: "b" }), denied);

  assert.equal(denied.statusCode, 429);
  assert.equal(fetchCalls, callsAfterFirst, "a throttled request must not reach Gemini");
});

test("rate limit: a rejected request still gets a request id for correlation", async () => {
  process.env.RATE_LIMIT_MAX_REQUESTS = "1";
  fetchStub = async () => geminiTextResponse("ok");
  await chatHandler(chatRequest({ message: "a" }), makeRes());

  const denied = makeRes();
  await chatHandler(chatRequest({ message: "b" }), denied);
  assert.equal(denied.body.requestId, denied.headers["x-request-id"]);
  assert.equal(denied.body.code, 429);
});

test("daily quota: exhausting it returns DAILY_QUOTA_EXCEEDED with Retry-After", async () => {
  process.env.RATE_LIMIT_DAILY_MAX = "1";
  fetchStub = async () => geminiTextResponse("ok");

  const first = makeRes();
  await chatHandler(chatRequest({ message: "a" }), first);
  assert.equal(first.statusCode, 200);

  const denied = makeRes();
  await chatHandler(chatRequest({ message: "b" }), denied);
  assert.equal(denied.statusCode, 429);
  assert.equal(denied.body.errorCode, "DAILY_QUOTA_EXCEEDED");
  assert.ok(Number(denied.headers["retry-after"]) > 0);
});

/* ---------------------------------------------------------------- *
 * /api/health
 * ---------------------------------------------------------------- */

test("health: non-GET/HEAD is 405", async () => {
  const res = makeRes();
  await healthHandler(makeReq({ method: "POST", headers: {} }), res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.body.errorCode, "METHOD_NOT_ALLOWED");
});

test("health: reports status without probing by default", async () => {
  const res = makeRes();
  await healthHandler(makeReq({ method: "GET", query: {} }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, "ok");
  assert.equal(res.body.gemini.hasKey, true);
  assert.equal(res.body.gemini.status, "not_tested");
  assert.equal(fetchCalls, 0);
});

test("health: the billable probe is rate limited to 6 per minute per client", async () => {
  fetchStub = async () => jsonResponse(200, {});

  for (let i = 0; i < 6; i += 1) {
    const allowed = makeRes();
    await healthHandler(makeReq({ method: "GET", query: { test: "gemini" } }), allowed);
    assert.equal(allowed.statusCode, 200, `probe ${i + 1}`);
  }

  const denied = makeRes();
  await healthHandler(makeReq({ method: "GET", query: { test: "gemini" } }), denied);
  assert.equal(denied.statusCode, 429);
  assert.ok(Number(denied.headers["retry-after"]) >= 1);
  assert.equal(fetchCalls, 6, "the throttled probe must not reach Gemini");
});

test("health: upstream error text is logged, not returned", async () => {
  const leak = '{"error":{"message":"quota for project secret-proj, key AIza-leaky"}}';
  fetchStub = async () => ({
    ok: false,
    status: 401,
    text: async () => leak,
    json: async () => ({}),
  });

  const res = makeRes();
  await healthHandler(makeReq({ method: "GET", query: { test: "gemini" } }), res);

  const serialised = JSON.stringify(res.body);
  assert.doesNotMatch(serialised, /secret-proj/);
  assert.doesNotMatch(serialised, /AIza-leaky/);
  assert.equal(res.body.gemini.status, "error_401");
  assert.equal(res.body.gemini.error, "Invalid API key or insufficient permissions");
});

test("health: a network failure is reported as a category", async () => {
  fetchStub = async () => {
    throw new Error("getaddrinfo ENOTFOUND internal-host");
  };

  const res = makeRes();
  await healthHandler(makeReq({ method: "GET", query: { test: "gemini" } }), res);

  assert.equal(res.body.gemini.status, "network_error");
  assert.equal(res.body.gemini.error, "Health check failed");
  assert.doesNotMatch(JSON.stringify(res.body), /internal-host/);
});

/* ---------------- F1: upstream timeouts and cancellation ---------------- */

/** A response that can also emit `close`, like a real ServerResponse. */
function makeDisconnectableRes() {
  const emitter = new EventEmitter();
  const res = makeRes();
  const baseEnd = res.end.bind(res);
  Object.assign(res, {
    writableEnded: false,
    on: emitter.on.bind(emitter),
    once: emitter.once.bind(emitter),
    removeListener: emitter.removeListener.bind(emitter),
    emit: emitter.emit.bind(emitter),
  });
  res.end = (chunk) => {
    res.writableEnded = true;
    return baseEnd(chunk);
  };
  return res;
}

/** A fetch stub that rejects with an AbortError when the guard aborts. */
function hangingFetch() {
  return (url, init) =>
    new Promise((_, reject) => {
      const abort = () =>
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      if (init?.signal?.aborted) return abort();
      init?.signal?.addEventListener("abort", abort);
    });
}

/** A streaming body whose reader never produces a chunk. */
function stalledStream() {
  return {
    ok: true,
    status: 200,
    body: {
      getReader() {
        return {
          read: () => new Promise(() => {}),
          cancel: async () => {},
        };
      },
    },
  };
}

test("a guard aborts on its deadline and reports timedOut", async () => {
  const guard = createUpstreamGuard(undefined, 10);
  assert.equal(guard.signal.aborted, false);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(guard.signal.aborted, true);
  assert.equal(guard.timedOut(), true);
  assert.equal(guard.cancelled(), false);
  guard.dispose();
});

test("a guard follows its source signal and reports cancelled", () => {
  const source = new AbortController();
  const guard = createUpstreamGuard(source.signal, 60_000);
  source.abort();
  assert.equal(guard.signal.aborted, true);
  assert.equal(guard.cancelled(), true);
  assert.equal(guard.timedOut(), false);
  guard.dispose();
});

test("a cancelled request starts no second model attempt", async () => {
  const source = new AbortController();
  const guard = createUpstreamGuard(source.signal, 60_000);
  let calls = 0;
  const fetchImpl = () => {
    calls += 1;
    source.abort();
    return Promise.reject(
      Object.assign(new Error("aborted"), { name: "AbortError" }),
    );
  };

  const result = await requestGemini({ apiKey: "k", body: "{}", guard, fetchImpl });
  guard.dispose();

  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "REQUEST_CANCELLED");
  assert.equal(calls, 1, "no model fallback after a cancel");
});

test("a timed-out request never falls back to the next model", async () => {
  const guard = createUpstreamGuard(undefined, 20);
  let calls = 0;
  const hang = hangingFetch();
  const fetchImpl = (url, init) => {
    calls += 1;
    return hang(url, init);
  };

  const result = await requestGemini({ apiKey: "k", body: "{}", guard, fetchImpl });
  guard.dispose();

  assert.equal(result.errorCode, "UPSTREAM_TIMEOUT");
  assert.equal(calls, 1);
});

test("/api/chat answers 504 on timeout and frees the concurrency slot", async () => {
  process.env.RATE_LIMIT_MAX_CONCURRENT = "1";
  process.env.GEMINI_TIMEOUT_MS = "40";
  fetchStub = hangingFetch();

  const res = makeRes();
  await chatHandler(jsonReq({ message: "hello" }), res);

  assert.equal(res.statusCode, 504);
  assert.equal(res.body.errorCode, "UPSTREAM_TIMEOUT");
  assert.ok(res.body.requestId);
  assert.equal(fetchCalls, 1, "a timeout is not retried automatically");

  fetchStub = async () => jsonResponse(200, { candidates: [] });
  const second = makeRes();
  await chatHandler(jsonReq({ message: "hello again" }), second);
  assert.notEqual(second.statusCode, 429);
  assert.equal(second.statusCode, 502);
  assert.equal(second.body.errorCode, "UPSTREAM_EMPTY_RESPONSE");
});

test("/api/chat ends quietly when the client disconnects mid-request", async () => {
  process.env.GEMINI_TIMEOUT_MS = "5000";
  fetchStub = hangingFetch();

  const res = makeDisconnectableRes();
  const pending = chatHandler(jsonReq({ message: "hello" }), res);

  await new Promise((resolve) => setTimeout(resolve, 20));
  res.emit("close");
  await pending;

  assert.equal(res.ended, true);
  assert.equal(res.body, undefined, "no envelope is written to a gone client");
  assert.equal(fetchCalls, 1);
});

test("/api/chat-stream answers 504 when the stream never produces a frame", async () => {
  process.env.GEMINI_STREAM_IDLE_TIMEOUT_MS = "30";
  fetchStub = async () => stalledStream();

  const res = makeRes();
  await streamHandler(jsonReq({ message: "hello" }), res);

  assert.equal(res.statusCode, 504);
  assert.equal(res.body.errorCode, "UPSTREAM_TIMEOUT");
  assert.equal(fetchCalls, 1);
});

test("/api/chat-stream stops and cancels upstream when the client leaves", async () => {
  process.env.GEMINI_STREAM_MAX_MS = "5000";
  let upstreamCancelled = false;
  fetchStub = async () => {
    const response = stalledStream();
    const original = response.body.getReader.bind(response.body);
    response.body.getReader = () => {
      const reader = original();
      return {
        read: reader.read,
        cancel: async () => {
          upstreamCancelled = true;
        },
      };
    };
    return response;
  };

  const res = makeDisconnectableRes();
  const pending = streamHandler(jsonReq({ message: "hello" }), res);

  await new Promise((resolve) => setTimeout(resolve, 20));
  res.emit("close");
  await pending;

  assert.equal(upstreamCancelled, true, "the upstream body must be cancelled");
  assert.equal(res.chunks.length, 0, "nothing is written to a gone client");
  assert.equal(res.ended, true);
});

test("a completed stream keeps every frame it sent and makes no second call", async () => {
  fetchStub = async () =>
    sseResponse([{ candidates: [{ content: { parts: [{ text: "Hello" }] } }] }]);

  const res = makeRes();
  await streamHandler(jsonReq({ message: "hello" }), res);

  const frames = parseSse(res.chunks);
  assert.deepEqual(frames[0], { text: "Hello" });
  assert.deepEqual(frames[frames.length - 1], { done: true });
  assert.equal(fetchCalls, 1);
});

/* ---------------- F3: health envelope and probe limits ---------------- */

test("health: 405 uses the shared envelope and request id", async () => {
  const res = makeRes();
  await healthHandler(makeReq({ method: "POST" }), res);

  assert.equal(res.statusCode, 405);
  assert.equal(res.body.errorCode, "METHOD_NOT_ALLOWED");
  assert.ok(res.body.requestId);
  assert.equal(res.headers["x-request-id"], res.body.requestId);
});

test("health: the probe shares the chat quota", async () => {
  process.env.RATE_LIMIT_DAILY_MAX = "1";
  fetchStub = async () =>
    jsonResponse(200, { candidates: [{ content: { parts: [{ text: "hi" }] } }] });

  const chatRes = makeRes();
  await chatHandler(jsonReq({ message: "hello" }), chatRes);
  assert.equal(chatRes.statusCode, 200);

  const probeRes = makeRes();
  await healthHandler(
    makeReq({ method: "GET", query: { test: "gemini" } }),
    probeRes,
  );

  assert.equal(probeRes.statusCode, 429);
  assert.equal(probeRes.body.errorCode, "DAILY_QUOTA_EXCEEDED");
  assert.ok(probeRes.body.requestId);
});

test("health: the probe never echoes upstream Gemini error text", async () => {
  fetchStub = async () =>
    jsonResponse(400, {
      error: { message: "API key SECRET-abc belongs to project SECRET-proj" },
    });

  const res = makeRes();
  await healthHandler(
    makeReq({ method: "GET", query: { test: "gemini" } }),
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(JSON.stringify(res.body).includes("SECRET"), false);
  assert.equal(res.body.gemini.error, "Gemini rejected the health check");
});

/* ---------------- F4: quota accounting policy ---------------- */

test("a malformed body refunds the daily unit but keeps the window hit", async () => {
  process.env.RATE_LIMIT_DAILY_MAX = "1";

  const badRes = makeRes();
  await chatHandler(
    makeReq({
      headers: { "content-type": "application/json" },
      chunks: ["{not json"],
    }),
    badRes,
  );
  assert.equal(badRes.statusCode, 400);

  fetchStub = async () =>
    jsonResponse(200, { candidates: [{ content: { parts: [{ text: "hi" }] } }] });
  const okRes = makeRes();
  await chatHandler(jsonReq({ message: "hello" }), okRes);
  assert.equal(okRes.statusCode, 200);
});

test("refunds do not make malformed requests unlimited", async () => {
  process.env.RATE_LIMIT_MAX_REQUESTS = "2";
  process.env.RATE_LIMIT_DAILY_MAX = "100";

  const sendMalformed = () =>
    chatHandler(
      makeReq({
        headers: { "content-type": "application/json" },
        chunks: ["{not json"],
      }),
      makeRes(),
    );

  await sendMalformed();
  await sendMalformed();

  const third = makeRes();
  await chatHandler(
    makeReq({
      headers: { "content-type": "application/json" },
      chunks: ["{not json"],
    }),
    third,
  );
  assert.equal(third.statusCode, 429, "the window hit is never refunded");
});

/** Upstream SSE stub whose reads are spaced out, so heartbeats have room. */
function slowSseResponse(chunks, gapMs) {
  const encoder = new TextEncoder();
  let index = 0;
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: {
      getReader() {
        return {
          async read() {
            if (index >= chunks.length) return { done: true };
            if (index > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
            const value = encoder.encode(
              `data: ${JSON.stringify(chunks[index])}\n\n`,
            );
            index += 1;
            return { done: false, value };
          },
          async cancel() {},
        };
      },
    },
  };
}

test("stream: a heartbeat comment keeps a quiet stream warm without becoming a frame", async () => {
  process.env.STREAM_HEARTBEAT_MS = "20";
  try {
    fetchStub = async () =>
      slowSseResponse(
        [
          { candidates: [{ content: { parts: [{ text: "first" }] } }] },
          { candidates: [{ content: { parts: [{ text: "second" }] } }] },
        ],
        80,
      );

    const res = makeRes();
    await streamHandler(chatRequest({ message: "hi" }), res);

    const raw = res.chunks.join("");
    assert.match(raw, /: ping\n\n/, "a heartbeat must be written during silence");
    // The comment is invisible to the frame contract.
    assert.deepEqual(parseSse(res.chunks), [
      { text: "first" },
      { text: "second" },
      { done: true },
    ]);
  } finally {
    delete process.env.STREAM_HEARTBEAT_MS;
  }
});

test("stream: heartbeats are not written when frames keep flowing", async () => {
  process.env.STREAM_HEARTBEAT_MS = "200";
  try {
    fetchStub = async () => sseResponse([
      { candidates: [{ content: { parts: [{ text: "a" }] } }] },
      { candidates: [{ content: { parts: [{ text: "b" }] } }] },
    ]);
    const res = makeRes();
    await streamHandler(chatRequest({ message: "hi" }), res);
    assert.doesNotMatch(res.chunks.join(""), /: ping/);
  } finally {
    delete process.env.STREAM_HEARTBEAT_MS;
  }
});
