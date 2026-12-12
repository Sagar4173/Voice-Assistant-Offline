/**
 * Time budgets shared by the browser client and /api/chat-stream.
 *
 * The values are ceilings, and they must stay ordered so exactly one side ever
 * decides the outcome. Every pair is chosen so the narrower budget expires
 * first and reports an explicit error instead of two timers racing:
 *
 *   heartbeat 15s  <  server idle 20s  <  client idle 30s
 *   server max 120s  <  client max 130s
 *
 * A heartbeat comment is written after `heartbeatMs` of write silence, so a
 * healthy but slow stream keeps arriving bytes and the client's idle timer
 * keeps resetting. When the upstream really stalls, the server's own idle
 * check (20s) fires first and writes an error frame the client can render;
 * the client's 30s idle abort is only the backstop for a dead connection.
 * The same ordering holds for the overall caps: the server stops at 120s and
 * tells the client, which gives up 10s later at 130s.
 *
 * `serverIdleMs` and `serverMaxMs` mirror the defaults in lib/api/gemini.ts.
 * Raising GEMINI_STREAM_IDLE_TIMEOUT_MS or GEMINI_STREAM_MAX_MS in the
 * environment means raising the client values here too; a test asserts the
 * defaults still line up.
 */
export const STREAM_TIMINGS = {
  /** Server: write a `: ping` comment after this much write silence. */
  heartbeatMs: 15_000,
  /** Server: abort the upstream after this much upstream silence. */
  serverIdleMs: 20_000,
  /** Server: hard stop for one streamed answer, upstream included. */
  serverMaxMs: 120_000,
  /** Client: give up when no frame (data or heartbeat) arrives in this window. */
  clientIdleMs: 30_000,
  /** Client: absolute ceiling for one streamed answer. */
  clientOverallMs: 130_000,
} as const;
