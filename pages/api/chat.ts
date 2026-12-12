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
} from "../../lib/api/gemini";
import { checkRateLimit, rateLimitFailure, readRateLimitConfig } from "../../lib/api/rateLimit";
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

// The body is read by hand so an oversized or malformed payload still gets the
// shared JSON error envelope instead of Next's plain-text reply.
export const config = { api: { bodyParser: false } };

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
  const limit = checkRateLimit(`chat:${identity.key}`, readRateLimitConfig());
  if (!limit.allowed) {
    return gate(rateLimitFailure(limit), limit.retryAfter);
  }

  // One guard for the whole request: it aborts the upstream call on the
  // deadline or when the client disconnects, and it is disposed in `finally`.
  const guard = createUpstreamGuard(undefined, readUpstreamTimeouts().requestMs);
  const stopTracking = trackClientDisconnect(req, res, () => guard.abort());
  const endQuietly = () => {
    if (!res.writableEnded) res.end();
  };

  try {
    const body = await readJsonBody(req, LIMITS.maxBodyBytes);
    if (!body.ok) {
      if (guard.cancelled()) return endQuietly();
      // Nothing was sent upstream, so the daily unit goes back; the window hit
      // stays so malformed traffic is still rate-limited.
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
      console.error(`[chat ${requestId}] GEMINI_API_KEY is not configured`);
      limit.refundDay();
      return gate({ ok: false, status: 500, ...CONFIG_MISSING_FAILURE });
    }

    const upstream = await requestGemini({
      apiKey,
      body: buildRequestBody(validation.value),
      guard,
    });

    if (!upstream.ok) {
      if (isCancelled(upstream)) {
        console.warn(`[chat ${requestId}] client disconnected before completion`);
        return endQuietly();
      }
      console.error(
        `[chat ${requestId}] upstream failure ${upstream.upstreamStatus ?? "network"}:`,
        upstream.detail,
      );
      return gate(toFailure(upstream));
    }

    // Body reading shares the guard's signal: a timeout or disconnect now
    // aborts the body stream instead of leaving it running.
    const payload = await upstream.response.json().catch(() => undefined);
    if (guard.cancelled()) {
      console.warn(`[chat ${requestId}] client disconnected before completion`);
      return endQuietly();
    }
    const text = extractText(payload).trim();

    if (!text) {
      if (guard.timedOut()) return gate(toFailure(TIMEOUT_FAILURE));
      console.error(`[chat ${requestId}] empty upstream response`);
      return gate(toFailure(EMPTY_RESPONSE_FAILURE));
    }

    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({
      message: text,
      timestamp: Date.now(),
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    });
  } catch (error) {
    if (guard.cancelled()) {
      console.warn(`[chat ${requestId}] client disconnected before completion`);
      return endQuietly();
    }
    if (guard.timedOut()) return gate(toFailure(TIMEOUT_FAILURE));
    console.error(`[chat ${requestId}] unhandled error:`, error);
    return gate({
      ok: false,
      status: 500,
      error: "Internal server error",
      errorCode: "INTERNAL_ERROR",
      message: "Something went wrong. Please try again.",
    });
  } finally {
    stopTracking();
    guard.dispose();
    limit.release();
  }
}
