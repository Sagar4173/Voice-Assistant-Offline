import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const { classifyStreamFailure } = load("utils/streamFailure.js");

test("partial text is kept and never retried", () => {
  const info = classifyStreamFailure({
    partialText: "Half an answer",
    errorCode: "UPSTREAM_UNAVAILABLE",
    httpStatus: 502,
  });
  assert.equal(info.partialText, "Half an answer");
  assert.equal(info.retryable, false);
});

test("a completed but empty response is not retried", () => {
  const info = classifyStreamFailure({
    errorCode: "UPSTREAM_EMPTY_RESPONSE",
  });
  assert.equal(info.retryable, false);
  assert.match(info.message, /empty/i);
});

test("a timeout or client abort is not retried", () => {
  assert.equal(classifyStreamFailure({ aborted: true }).retryable, false);
  assert.equal(
    classifyStreamFailure({ errorCode: "UPSTREAM_TIMEOUT", httpStatus: 504 })
      .retryable,
    false,
  );
});

test("rate limits and quota rejections are not retried", () => {
  for (const errorCode of [
    "RATE_LIMITED",
    "CONCURRENCY_LIMITED",
    "DAILY_QUOTA_EXCEEDED",
    "UPSTREAM_RATE_LIMITED",
  ]) {
    const info = classifyStreamFailure({ errorCode, httpStatus: 429 });
    assert.equal(info.retryable, false, errorCode);
  }
});

test("a request that never reached the API is retryable", () => {
  assert.equal(
    classifyStreamFailure({ networkError: true }).retryable,
    true,
  );
});

test("only an unreachable upstream on 5xx may be retried", () => {
  assert.equal(
    classifyStreamFailure({
      httpStatus: 502,
      errorCode: "UPSTREAM_UNAVAILABLE",
    }).retryable,
    true,
  );
  assert.equal(
    classifyStreamFailure({
      httpStatus: 500,
      errorCode: "INTERNAL_ERROR",
    }).retryable,
    false,
  );
});

test("unknown failures get a generic, non-retryable message", () => {
  const info = classifyStreamFailure({});
  assert.equal(info.retryable, false);
  assert.ok(info.message.length > 0);
  assert.equal(info.partialText, "");
});

test("a user stop keeps partial text and is marked stopped", () => {
  const info = classifyStreamFailure({
    aborted: true,
    errorCode: "CLIENT_CANCELLED",
    partialText: "Half an answer",
  });
  assert.equal(info.partialText, "Half an answer");
  assert.equal(info.retryable, false);
  assert.match(info.message, /stopped/i);
});

test("each client timeout code explains itself and is never retried", () => {
  for (const [errorCode, pattern] of [
    ["CLIENT_STREAM_IDLE_TIMEOUT", /stopped responding/i],
    ["CLIENT_STREAM_TIMEOUT", /too long/i],
  ]) {
    const info = classifyStreamFailure({ aborted: true, errorCode });
    assert.equal(info.retryable, false);
    assert.equal(info.errorCode, errorCode);
    assert.match(info.message, pattern);
  }
});

test("a truncated stream is surfaced, never retried", () => {
  const info = classifyStreamFailure({
    errorCode: "STREAM_TRUNCATED",
    partialText: "half",
  });
  assert.equal(info.retryable, false);
  assert.equal(info.partialText, "half");
});

test("a bare abort without a code keeps the generic wording", () => {
  const info = classifyStreamFailure({ aborted: true });
  assert.equal(info.message, "The request was cancelled or timed out.");
});

test("retry is only possible when nothing at all arrived", () => {
  const cases = [
    { partialText: "x" },
    { aborted: true },
    { errorCode: "UPSTREAM_EMPTY_RESPONSE" },
    { errorCode: "STREAM_TRUNCATED" },
    { errorCode: "RATE_LIMITED", httpStatus: 429 },
    { errorCode: "UPSTREAM_TIMEOUT", httpStatus: 504 },
  ];
  for (const input of cases) {
    const info = classifyStreamFailure(input);
    assert.equal(info.retryable, false, JSON.stringify(input));
  }
  // The single billable-safe retry: fetch never reached our API.
  assert.equal(classifyStreamFailure({ networkError: true }).retryable, true);
});
