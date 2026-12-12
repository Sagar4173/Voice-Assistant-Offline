import { test } from "node:test";
import assert from "node:assert/strict";
import { load, jsonResponse, sseResponse } from "./helpers.mjs";

const {
  GEMINI_MODELS,
  PRIMARY_MODEL,
  SYSTEM_PROMPT,
  generateUrl,
  streamUrl,
  buildContents,
  buildRequestBody,
  extractText,
  mapUpstreamFailure,
  toFailure,
  requestGemini,
  EMPTY_RESPONSE_FAILURE,
  CONFIG_MISSING_FAILURE,
} = load("lib/api/gemini.js");

test("the health-check model is the primary model both routes use", () => {
  assert.equal(PRIMARY_MODEL, GEMINI_MODELS[0]);
  assert.equal(PRIMARY_MODEL, "gemini-3.5-flash");
  assert.match(generateUrl(PRIMARY_MODEL), /models\/gemini-3\.5-flash:generateContent$/);
  assert.match(streamUrl(PRIMARY_MODEL), /:streamGenerateContent\?alt=sse$/);
});

test("buildContents maps history roles and appends the new message", () => {
  const contents = buildContents({
    message: "and now?",
    conversationHistory: [
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
    ],
  });
  assert.deepEqual(contents, [
    { role: "user", parts: [{ text: "hi" }] },
    { role: "model", parts: [{ text: "hello" }] },
    { role: "user", parts: [{ text: "and now?" }] },
  ]);
});

test("buildRequestBody carries the shared system prompt and generation config", () => {
  const body = JSON.parse(buildRequestBody({ message: "hi", conversationHistory: [] }));
  assert.equal(body.systemInstruction.parts[0].text, SYSTEM_PROMPT);
  assert.deepEqual(body.contents, [{ role: "user", parts: [{ text: "hi" }] }]);
  assert.equal(typeof body.generationConfig.temperature, "number");
});

test("extractText joins parts, ignores non-text parts and tolerates bad shapes", () => {
  assert.equal(
    extractText({ candidates: [{ content: { parts: [{ text: "a" }, { inlineData: {} }, { text: "b" }] } }] }),
    "ab",
  );
  for (const payload of [null, {}, { candidates: [] }, { candidates: [{ content: {} }] }]) {
    assert.equal(extractText(payload), "");
  }
});

test("every upstream status maps onto the envelope with a fixed, safe message", () => {
  const detail = { error: { message: "AIza-LeakyKey for project prod-1234" } };

  const cases = [
    [400, "UPSTREAM_INVALID_REQUEST", 400],
    [401, "UPSTREAM_AUTH", 403],
    [403, "UPSTREAM_AUTH", 403],
    [429, "UPSTREAM_RATE_LIMITED", 429],
    [500, "UPSTREAM_UNAVAILABLE", 502],
    [503, "UPSTREAM_UNAVAILABLE", 502],
    [418, "UPSTREAM_UNAVAILABLE", 502],
  ];

  for (const [status, errorCode, clientStatus] of cases) {
    const failure = mapUpstreamFailure(status, detail);
    assert.equal(failure.errorCode, errorCode, String(status));
    assert.equal(toFailure(failure).status, clientStatus, String(status));

    const serialised = JSON.stringify(toFailure(failure));
    assert.doesNotMatch(serialised, /AIza-LeakyKey/);
    assert.doesNotMatch(serialised, /prod-1234/);
    assert.equal("detail" in toFailure(failure), false, "upstream detail stays server-side");
  }
});

test("the sentinel failures also map to client statuses without leaking config", () => {
  assert.equal(toFailure(EMPTY_RESPONSE_FAILURE).status, 502);
  assert.equal(toFailure(EMPTY_RESPONSE_FAILURE).errorCode, "UPSTREAM_EMPTY_RESPONSE");
  assert.equal(
    CONFIG_MISSING_FAILURE.errorCode,
    "AI_CONFIG_MISSING",
  );
  assert.doesNotMatch(JSON.stringify(CONFIG_MISSING_FAILURE), /AIza/);
});

test("requestGemini sends the key in a header, never in the URL", async () => {
  let captured;
  const failure = await requestGemini({
    apiKey: "secret-key",
    body: "{}",
    models: [PRIMARY_MODEL],
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return jsonResponse(200, {});
    },
  });

  assert.equal(failure.ok, true);
  assert.doesNotMatch(captured.url, /secret-key/);
  assert.equal(captured.init.headers["x-goog-api-key"], "secret-key");
  assert.equal(captured.init.method, "POST");
});

test("requestGemini falls through 429/404 to the next model and stops when one works", async () => {
  const statuses = [429, 200];
  let calls = 0;
  const result = await requestGemini({
    apiKey: "k",
    body: "{}",
    models: GEMINI_MODELS,
    fetchImpl: async () => {
      const status = statuses[calls];
      calls += 1;
      return status === 200 ? jsonResponse(200, {}) : jsonResponse(status, {});
    },
  });

  assert.equal(result.ok, true);
  assert.equal(calls, 2);
  assert.equal(result.model, GEMINI_MODELS[1]);
});

test("requestGemini does not retry on 4xx that the other model cannot fix", async () => {
  let calls = 0;
  const result = await requestGemini({
    apiKey: "k",
    body: "{}",
    models: GEMINI_MODELS,
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(400, {});
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "UPSTREAM_INVALID_REQUEST");
  assert.equal(calls, 1);
});

test("requestGemini turns a network throw into UPSTREAM_UNAVAILABLE", async () => {
  const result = await requestGemini({
    apiKey: "k",
    body: "{}",
    fetchImpl: async () => {
      throw new Error("ECONNRESET");
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "UPSTREAM_UNAVAILABLE");
  assert.ok(result.detail instanceof Error, "the cause is kept for server-side logs");
  assert.doesNotMatch(JSON.stringify(toFailure(result)), /ECONNRESET/);
});

test("requestGemini returns the stream body untouched for SSE", async () => {
  const upstream = sseResponse([{ candidates: [] }]);
  const result = await requestGemini({
    apiKey: "k",
    body: "{}",
    stream: true,
    fetchImpl: async () => upstream,
  });

  assert.equal(result.ok, true);
  assert.equal(result.response, upstream);
});
