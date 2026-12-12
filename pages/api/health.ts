import type { NextApiRequest, NextApiResponse } from "next";
import { sendError } from "../../lib/api/errors";
import {
  createUpstreamGuard,
  PRIMARY_MODEL,
} from "../../lib/api/gemini";
import {
  checkRateLimit,
  readRateLimitConfig,
  type RateLimitConfig,
} from "../../lib/api/rateLimit";
import { newRequestId, resolveClientIdentity } from "../../lib/api/request";

/**
 * The `?test=gemini` probe spends real quota and is reachable by anyone who can
 * reach the site, so it gets a tighter budget than the chat endpoints: six
 * calls a minute, one in flight. It draws from the *same* bucket as the chat
 * endpoints, so alternating between the probe and /api/chat cannot multiply the
 * daily allowance.
 */
const HEALTH_PROBE_LIMIT: Partial<RateLimitConfig> = {
  windowMs: 60_000,
  maxRequests: 6,
  maxConcurrent: 1,
};

const PROBE_TIMEOUT_MS = 10_000;

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const requestId = newRequestId();
  res.setHeader("X-Request-Id", requestId);

  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendError(res, {
      status: 405,
      error: "Method not allowed",
      errorCode: "METHOD_NOT_ALLOWED",
      message: "Only GET requests are allowed",
      requestId,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const hasKey = !!apiKey;

  let geminiStatus = "not_tested";
  let geminiError: string | null = null;

  if (hasKey && req.query.test === "gemini") {
    const identity = resolveClientIdentity(req);
    const base = readRateLimitConfig();
    const probeLimit = checkRateLimit(`chat:${identity.key}`, {
      ...base,
      ...HEALTH_PROBE_LIMIT,
    });

    if (!probeLimit.allowed) {
      return sendError(res, {
        status: 429,
        error: "Too many requests",
        errorCode: probeLimit.errorCode ?? "RATE_LIMITED",
        message: "The health probe has been called too often. Try again later.",
        requestId,
        retryAfter: probeLimit.retryAfter,
      });
    }

    const guard = createUpstreamGuard(undefined, PROBE_TIMEOUT_MS);
    try {
      const testResponse = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${PRIMARY_MODEL}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: "Hi" }] }],
            generationConfig: { maxOutputTokens: 5 },
          }),
          signal: guard.signal,
        },
      );

      geminiStatus = testResponse.ok ? "ok" : `error_${testResponse.status}`;
      if (!testResponse.ok) {
        // Upstream text can name projects, quotas and key fragments: keep it in
        // the log, return only the category.
        const detail = await testResponse.text().catch(() => "");
        console.error(
          `[health ${requestId}] Gemini probe failed with ${testResponse.status}:`,
          detail.slice(0, 500),
        );
        geminiError =
          testResponse.status === 401 || testResponse.status === 403
            ? "Invalid API key or insufficient permissions"
            : testResponse.status === 429
              ? "Quota exceeded"
              : "Gemini rejected the health check";
      }
    } catch (error) {
      if (guard.timedOut()) {
        console.error(`[health ${requestId}] Gemini probe timed out`);
        geminiStatus = "timeout";
        geminiError = "Health check timed out";
      } else {
        console.error(`[health ${requestId}] Gemini probe could not connect:`, error);
        geminiStatus = "network_error";
        geminiError = "Health check failed";
      }
    } finally {
      // The probe is billable once it was admitted, so no daily refund here.
      guard.dispose();
      probeLimit.release();
    }
  }

  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({
    status: "ok",
    timestamp: Date.now(),
    requestId,
    version: "1.0.0",
    gemini: {
      hasKey,
      model: PRIMARY_MODEL,
      status: geminiStatus,
      error: geminiError,
    },
  });
}
