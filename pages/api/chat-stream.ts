import type { NextApiRequest, NextApiResponse } from "next";
import { sendError } from "../../lib/api/errors";
import {
  buildRequestBody,
  CONFIG_MISSING_FAILURE,
  createUpstreamGuard,
  EMPTY_RESPONSE_FAILURE,
  extractText,
  isCancelled,
  readUpstreamTimeouts,
  requestGemini,
  TIMEOUT_FAILURE,
  toFailure,
  type UpstreamGuard,
} from "../../lib/api/gemini";
import {
  checkRateLimit,
  rateLimitFailure,
  readRateLimitConfig,
} from "../../lib/api/rateLimit";
import {
  checkJsonContentType,
  checkOrigin,
  newRequestId,
  readJsonBody,
  resolveClientIdentity,
  trackClientDisconnect,
  type RequestFailure,
} from "../../lib/api/request";
import { LIMITS, validateChatPayload } from "../../lib/api/validate";
import { STREAM_TIMINGS } from "../../utils/streamTimings";

/**
 * `maxDuration` (seconds) is a Vercel/Next platform hint, not a local runtime
 * limit: the function is killed when it elapses. It sits above
 * STREAM_TIMINGS.serverMaxMs so the route always ends the stream itself with a
 * `done` or `error` frame rather than being cut mid-frame.
 */
export const config = {
  api: { bodyParser: false },
  // Must be a literal: Next parses this at build time. 130s sits above
  // STREAM_TIMINGS.serverMaxMs (120s) so the route always ends the stream with
  // a frame; a test asserts that ordering.
  maxDuration: 130,
};

type GuardedRead =
  | { kind: "chunk"; done: boolean; value?: Uint8Array }
  | { kind: "timeout" }
  | { kind: "cancelled" };

/**
 * `reader.read()` plus two deadlines: the per-chunk idle gap and the guard's
 * overall deadline / client disconnect. Resolves instead of throwing so the
 * caller can tell "slow" from "client gone" and clean the upstream body up.
 */
function guardedRead(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  guard: UpstreamGuard,
  idleMs: number,
): Promise<GuardedRead> {
  return new Promise((resolve, reject) => {
    let settled = false;

    function cleanup() {
      clearTimeout(timer);
      guard.signal.removeEventListener("abort", onAbort);
    }
    function finish(result: GuardedRead) {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    }
    function fail(error: unknown) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    }
    function onAbort() {
      finish(guard.timedOut() ? { kind: "timeout" } : { kind: "cancelled" });
    }

    const timer = setTimeout(() => finish({ kind: "timeout" }), idleMs);
    guard.signal.addEventListener("abort", onAbort, { once: true });
    if (guard.signal.aborted) {
      onAbort();
      return;
    }

    reader.read().then(
      (result) =>
        finish({ kind: "chunk", done: result.done, value: result.value }),
      fail,
    );
  });
}

/**
 * Heartbeat interval, overridable through STREAM_HEARTBEAT_MS so tests can
 * shorten it and an operator can tune it per deployment. Zero disables it. It
 * must stay below GEMINI_STREAM_IDLE_TIMEOUT_MS, or the server would abort for
 * upstream silence before ever writing a ping.
 */
function readHeartbeatMs(): number {
  const raw = process.env.STREAM_HEARTBEAT_MS;
  if (!raw) return STREAM_TIMINGS.heartbeatMs;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : STREAM_TIMINGS.heartbeatMs;
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const requestId = newRequestId();
  res.setHeader("X-Request-Id", requestId);

  if (req.method !== "POST") {
    return sendError(res, {
      status: 405,
      error: "Method not allowed",
      errorCode: "METHOD_NOT_ALLOWED",
      message: "Only POST requests are allowed",
      requestId,
      headers: { Allow: "POST" },
    });
  }

  const gate = (failure: RequestFailure, retryAfter?: number) =>
    sendError(res, { ...failure, requestId, retryAfter });

  const origin = checkOrigin(req);
  if (!origin.ok) return gate(origin);

  const contentType = checkJsonContentType(req);
  if (!contentType.ok) return gate(contentType);

  const identity = resolveClientIdentity(req);
  // Shared with /api/chat on purpose: streaming and non-streaming requests must
  // draw from one budget, otherwise a client can double its daily allowance by
  // alternating endpoints.
  const limit = checkRateLimit(`chat:${identity.key}`, readRateLimitConfig());
  if (!limit.allowed) {
    return gate(rateLimitFailure(limit), limit.retryAfter);
  }

  const timeouts = readUpstreamTimeouts();
  const guard = createUpstreamGuard(undefined, timeouts.streamMaxMs);
  const stopTracking = trackClientDisconnect(req, res, () => guard.abort());
  const endQuietly = () => {
    if (!res.writableEnded) res.end();
  };

  let streamStarted = false;

  // A `: ping` comment every heartbeatMs of write silence keeps the connection
  // warm through proxies and resets the client's idle timer. Comment lines
  // carry no frame, so the text/done/error contract is unchanged.
  const heartbeatMs = readHeartbeatMs();
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let lastWriteAt = 0;
  const stopHeartbeat = () => {
    if (heartbeatTimer !== undefined) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
  };
  const startHeartbeat = () => {
    if (heartbeatTimer !== undefined || heartbeatMs <= 0) return;
    lastWriteAt = Date.now();
    heartbeatTimer = setInterval(() => {
      if (guard.cancelled() || res.writableEnded) {
        stopHeartbeat();
        return;
      }
      if (Date.now() - lastWriteAt < heartbeatMs) return;
      if (res.write(": ping\n\n")) lastWriteAt = Date.now();
    }, heartbeatMs);
    (heartbeatTimer as unknown as { unref?: () => void }).unref?.();
  };

  try {
    const body = await readJsonBody(req, LIMITS.maxBodyBytes);
    if (!body.ok) {
      if (guard.cancelled()) return endQuietly();
      limit.refundDay();
      return gate(body);
    }

    const validation = validateChatPayload(body.value);
    if (!validation.ok) {
      limit.refundDay();
      return gate(validation);
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error(
        `[chat-stream ${requestId}] GEMINI_API_KEY is not configured`,
      );
      limit.refundDay();
      return gate({ ok: false, status: 500, ...CONFIG_MISSING_FAILURE });
    }

    const upstream = await requestGemini({
      apiKey,
      body: buildRequestBody(validation.value),
      stream: true,
      guard,
    });

    if (!upstream.ok) {
      if (isCancelled(upstream)) {
        console.warn(
          `[chat-stream ${requestId}] client disconnected before completion`,
        );
        return endQuietly();
      }
      console.error(
        `[chat-stream ${requestId}] upstream failure ${upstream.upstreamStatus ?? "network"}:`,
        upstream.detail,
      );
      // Nothing has been streamed yet, so a normal JSON error is still possible.
      return gate(toFailure(upstream));
    }

    const reader = upstream.response.body?.getReader();
    if (!reader) {
      console.error(`[chat-stream ${requestId}] upstream sent no stream body`);
      return gate(toFailure(EMPTY_RESPONSE_FAILURE));
    }

    const decoder = new TextDecoder();
    let buffer = "";
    let producedText = false;

    /** Commits to SSE: headers out, heartbeat running. Idempotent. */
    const beginStream = () => {
      if (streamStarted) return;
      streamStarted = true;
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-store");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();
      startHeartbeat();
    };

    // Headers are committed with the first frame, so a request that times out
    // or fails before any text still answers with the normal JSON envelope.
    // The heartbeat therefore covers gaps *inside* a stream; the window before
    // the first token is bounded by the upstream idle timeout (20s), which is
    // well under a typical proxy's idle limit.
    const writeFrame = (frame: Record<string, unknown>) => {
      if (guard.cancelled() || res.writableEnded) return;
      beginStream();
      res.write(`data: ${JSON.stringify(frame)}\n\n`);
      lastWriteAt = Date.now();
    };

    /**
     * A failure that surfaces after the stream opened can no longer be a JSON
     * response — the status line is already sent. Report it as an error frame
     * followed by done, which is what the client expects mid-stream.
     */
    const failStreamOrGate = (failure: RequestFailure) => {
      if (!streamStarted) return gate(failure);
      writeFrame({
        error: failure.message,
        errorCode: failure.errorCode,
        requestId,
      });
      writeFrame({ done: true });
      return res.end();
    };

    try {
      while (true) {
        const read = await guardedRead(reader, guard, timeouts.streamIdleMs);
        if (read.kind === "cancelled") {
          // Client went away: stop the upstream body immediately and say
          // nothing. No retry, no second billable call.
          await reader.cancel().catch(() => {});
          console.warn(
            `[chat-stream ${requestId}] client disconnected mid-stream`,
          );
          return endQuietly();
        }
        if (read.kind === "timeout") {
          await reader.cancel().catch(() => {});
          console.error(
            `[chat-stream ${requestId}] upstream stream timed out`,
          );
          // Headers are already out once we are reading, so this is an error
          // frame; failStreamOrGate keeps the JSON path for a pre-stream stop.
          return failStreamOrGate(toFailure(TIMEOUT_FAILURE));
        }
        if (read.kind !== "chunk") return endQuietly();
        if (read.done) break;

        buffer += decoder.decode(read.value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const data = line.slice(6).trim();
          if (!data || data === "[DONE]") continue;

          try {
            const text = extractText(JSON.parse(data));
            if (!text) continue;
            producedText = true;
            writeFrame({ text });
          } catch {
            // Malformed upstream frame: skip it, the rest of the stream is fine.
          }
        }
      }
    } catch (error) {
      if (guard.cancelled()) {
        await reader.cancel().catch(() => {});
        return endQuietly();
      }
      console.error(`[chat-stream ${requestId}] stream read failed:`, error);
      if (guard.timedOut() && !producedText) {
        return failStreamOrGate(toFailure(TIMEOUT_FAILURE));
      }
      writeFrame({
        error: "The response was interrupted.",
        errorCode: "UPSTREAM_UNAVAILABLE",
        requestId,
      });
    }

    if (!producedText) {
      // Without this the client used to finish with an empty bubble.
      console.error(`[chat-stream ${requestId}] empty upstream stream`);
      if (guard.timedOut()) {
        return failStreamOrGate(toFailure(TIMEOUT_FAILURE));
      }
      writeFrame({
        error: EMPTY_RESPONSE_FAILURE.message,
        errorCode: EMPTY_RESPONSE_FAILURE.errorCode,
        requestId,
      });
    }

    writeFrame({ done: true });
    res.end();
  } catch (error) {
    if (guard.cancelled()) return endQuietly();
    console.error(`[chat-stream ${requestId}] unhandled error:`, error);
    if (streamStarted) {
      res.write(
        `data: ${JSON.stringify({
          error: "Something went wrong. Please try again.",
          errorCode: "INTERNAL_ERROR",
          requestId,
        })}\n\n`,
      );
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
      return;
    }
    if (guard.timedOut()) return gate(toFailure(TIMEOUT_FAILURE));
    return gate({
      ok: false,
      status: 500,
      error: "Internal server error",
      errorCode: "INTERNAL_ERROR",
      message: "Something went wrong. Please try again.",
    });
  } finally {
    stopHeartbeat();
    stopTracking();
    guard.dispose();
    limit.release();
  }
}
