import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const { STREAM_TIMINGS } = load("utils/streamTimings.js");
const { DEFAULT_STREAM_IDLE_TIMEOUT_MS, DEFAULT_STREAM_MAX_MS } = load(
  "lib/api/gemini.js",
);

/**
 * The client and the server each own timers for the same stream. These
 * assertions are the contract that stops them racing: the narrower budget must
 * always expire first, so one side decides and the other sees a real error
 * frame instead of a simultaneous abort.
 */
test("timing: the budgets are ordered so exactly one side ever times out", () => {
  assert.ok(
    STREAM_TIMINGS.heartbeatMs < STREAM_TIMINGS.serverIdleMs,
    "a heartbeat must be written before the server gives up on upstream silence",
  );
  assert.ok(
    STREAM_TIMINGS.serverIdleMs < STREAM_TIMINGS.clientIdleMs,
    "the server must report its own idle timeout before the client aborts",
  );
  assert.ok(
    STREAM_TIMINGS.serverMaxMs < STREAM_TIMINGS.clientOverallMs,
    "the server must stop (and send an error frame) before the client gives up",
  );
  assert.ok(
    STREAM_TIMINGS.clientIdleMs < STREAM_TIMINGS.clientOverallMs,
    "the idle backstop must fire before the absolute ceiling",
  );
});

test("timing: the shared server values still match lib/api/gemini.ts", () => {
  assert.equal(STREAM_TIMINGS.serverIdleMs, DEFAULT_STREAM_IDLE_TIMEOUT_MS);
  assert.equal(STREAM_TIMINGS.serverMaxMs, DEFAULT_STREAM_MAX_MS);
});

test("timing: a client idle window tolerates at least one missed heartbeat", () => {
  // Two heartbeat intervals must fit inside the client idle window, so a
  // single dropped or delayed ping cannot abort a healthy stream.
  assert.ok(STREAM_TIMINGS.clientIdleMs >= STREAM_TIMINGS.heartbeatMs * 2);
});

test("timing: the route's maxDuration leaves room for the server's own cap", () => {
  // Next parses `config` statically, so it is a literal; keep it above the
  // stream ceiling or the platform kills the function mid-frame.
  const routeConfig = load("pages/api/chat-stream.js").config;
  assert.ok(routeConfig.maxDuration * 1000 > STREAM_TIMINGS.serverMaxMs);
});

test("timing: every budget is a positive number of milliseconds", () => {
  for (const [name, value] of Object.entries(STREAM_TIMINGS)) {
    assert.equal(typeof value, "number", name);
    assert.ok(Number.isFinite(value) && value > 0, name);
  }
});
