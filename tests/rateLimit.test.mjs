import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const {
  checkRateLimit,
  resetRateLimitState,
  rateLimitStateSize,
  rateLimitFailure,
  readRateLimitConfig,
  DEFAULT_RATE_LIMIT,
} = load("lib/api/rateLimit.js");

const T0 = Date.UTC(2026, 11, 12, 10, 0, 0);

const config = (overrides = {}) => ({
  windowMs: 60_000,
  maxRequests: 3,
  maxConcurrent: 2,
  dailyMax: 100,
  ...overrides,
});

beforeEach(() => resetRateLimitState());

test("allows up to maxRequests inside the window, then denies", () => {
  const c = config();
  for (let i = 0; i < c.maxRequests; i += 1) {
    const decision = checkRateLimit("ip:1", c, T0 + i);
    assert.equal(decision.allowed, true, `request ${i}`);
    assert.equal(decision.remaining, c.maxRequests - i - 1);
    decision.release();
  }

  const denied = checkRateLimit("ip:1", c, T0 + 10);
  assert.equal(denied.allowed, false);
  assert.equal(denied.errorCode, "RATE_LIMITED");
  assert.ok(denied.retryAfter >= 1 && denied.retryAfter <= 60);
});

test("the sliding window forgets old hits", () => {
  const c = config({ maxRequests: 1, windowMs: 1000 });
  assert.equal(checkRateLimit("ip:2", c, T0).allowed, true);
  assert.equal(checkRateLimit("ip:2", c, T0 + 500).allowed, false);
  assert.equal(checkRateLimit("ip:2", c, T0 + 1001).allowed, true);
});

test("denied concurrency does not consume quota", () => {
  const c = config({ maxConcurrent: 1, maxRequests: 5 });
  const first = checkRateLimit("ip:3", c, T0);
  assert.equal(first.allowed, true);

  const second = checkRateLimit("ip:3", c, T0 + 1);
  assert.equal(second.allowed, false);
  assert.equal(second.errorCode, "CONCURRENCY_LIMITED");

  first.release();
  const third = checkRateLimit("ip:3", c, T0 + 2);
  assert.equal(third.allowed, true);
  assert.equal(third.remaining, 3);
});

test("release is idempotent and never goes negative", () => {
  const c = config({ maxConcurrent: 1 });
  const decision = checkRateLimit("ip:4", c, T0);
  decision.release();
  decision.release();
  const next = checkRateLimit("ip:4", c, T0 + 1);
  assert.equal(next.allowed, true);
});

test("a denial returns a no-op release", () => {
  const c = config({ maxRequests: 1 });
  checkRateLimit("ip:5", c, T0).release();
  const denied = checkRateLimit("ip:5", c, T0 + 1);
  assert.equal(denied.allowed, false);
  assert.doesNotThrow(() => denied.release());
});

test("daily quota denies with seconds until UTC midnight and resets the next day", () => {
  const c = config({ dailyMax: 2, maxRequests: 100, maxConcurrent: 100 });
  checkRateLimit("ip:6", c, T0).release();
  checkRateLimit("ip:6", c, T0 + 1).release();

  const denied = checkRateLimit("ip:6", c, T0 + 2);
  assert.equal(denied.allowed, false);
  assert.equal(denied.errorCode, "DAILY_QUOTA_EXCEEDED");
  assert.ok(denied.retryAfter > 3600 && denied.retryAfter <= 86400);

  const tomorrow = Date.UTC(2026, 11, 13, 0, 0, 1);
  assert.equal(checkRateLimit("ip:6", c, tomorrow).allowed, true);
});

test("separate keys keep separate budgets", () => {
  const c = config({ maxRequests: 1 });
  checkRateLimit("ip:7", c, T0).release();
  assert.equal(checkRateLimit("ip:7", c, T0).allowed, false);
  assert.equal(checkRateLimit("ip:8", c, T0).allowed, true);
});

test("state stays bounded per key so buckets do not leak on read", () => {
  const c = config();
  checkRateLimit("ip:9", c, T0);
  assert.equal(rateLimitStateSize(), 1);
  resetRateLimitState();
  assert.equal(rateLimitStateSize(), 0);
});

test("readRateLimitConfig uses defaults and honours env overrides", () => {
  assert.deepEqual(readRateLimitConfig({}), DEFAULT_RATE_LIMIT);

  const env = {
    RATE_LIMIT_WINDOW_MS: "1000",
    RATE_LIMIT_MAX_REQUESTS: "7",
    RATE_LIMIT_MAX_CONCURRENT: "2",
    RATE_LIMIT_DAILY_MAX: "50",
  };
  assert.deepEqual(readRateLimitConfig(env), {
    windowMs: 1000,
    maxRequests: 7,
    maxConcurrent: 2,
    dailyMax: 50,
  });

  for (const bad of ["0", "-5", "abc", ""]) {
    const parsed = readRateLimitConfig({ RATE_LIMIT_MAX_REQUESTS: bad });
    assert.equal(parsed.maxRequests, DEFAULT_RATE_LIMIT.maxRequests, bad);
  }
});

test("rateLimitFailure maps each denial to a 429 envelope", () => {
  for (const errorCode of ["RATE_LIMITED", "CONCURRENCY_LIMITED", "DAILY_QUOTA_EXCEEDED"]) {
    const failure = rateLimitFailure({ allowed: false, errorCode, retryAfter: 5, release() {} });
    assert.equal(failure.ok, false);
    assert.equal(failure.status, 429);
    assert.equal(failure.errorCode, errorCode);
    assert.ok(failure.error.length > 0);
    assert.ok(failure.message.length > 0);
  }
});
