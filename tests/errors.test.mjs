import { test } from "node:test";
import assert from "node:assert/strict";
import { load, makeRes } from "./helpers.mjs";

const { createApiErrorBody, sendError } = load("lib/api/errors.js");

test("builds the full envelope with the numeric code mirroring the status", () => {
  const body = createApiErrorBody({
    status: 429,
    error: "Too many requests",
    errorCode: "RATE_LIMITED",
    message: "slow down",
    requestId: "req_1",
  });

  assert.deepEqual(body, {
    error: "Too many requests",
    message: "slow down",
    code: 429,
    errorCode: "RATE_LIMITED",
    requestId: "req_1",
  });
});

test("includes retryAfter only when it is a number", () => {
  const withRetry = createApiErrorBody({
    status: 429,
    error: "e",
    errorCode: "RATE_LIMITED",
    message: "m",
    requestId: "r",
    retryAfter: 12,
  });
  assert.equal(withRetry.retryAfter, 12);

  const without = createApiErrorBody({
    status: 400,
    error: "e",
    errorCode: "INVALID_BODY",
    message: "m",
    requestId: "r",
  });
  assert.equal("retryAfter" in without, false);
});

test("sendError writes status, request id, no-store and Retry-After", () => {
  const res = makeRes();
  sendError(res, {
    status: 429,
    error: "Too many requests",
    errorCode: "RATE_LIMITED",
    message: "slow down",
    requestId: "req_abc",
    retryAfter: 30,
  });

  assert.equal(res.statusCode, 429);
  assert.equal(res.headers["x-request-id"], "req_abc");
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(res.headers["retry-after"], "30");
  assert.equal(res.body.code, 429);
  assert.equal(res.body.errorCode, "RATE_LIMITED");
  assert.equal(res.body.requestId, "req_abc");
});

test("sendError never invents upstream detail", () => {
  const res = makeRes();
  const body = sendError(res, {
    status: 502,
    error: "Service unavailable",
    errorCode: "UPSTREAM_UNAVAILABLE",
    message: "Unable to connect to AI service. Please try again.",
    requestId: "req_x",
  });

  assert.equal(body.message, "Unable to connect to AI service. Please try again.");
  assert.equal(Object.keys(body).sort().join(","), "code,error,errorCode,message,requestId");
});

test("sendError applies extra headers such as Allow", () => {
  const res = makeRes();
  sendError(res, {
    status: 405,
    error: "Method not allowed",
    errorCode: "METHOD_NOT_ALLOWED",
    message: "Only POST requests are allowed",
    requestId: "req_m",
    headers: { Allow: "POST" },
  });
  assert.equal(res.headers.allow, "POST");
});
