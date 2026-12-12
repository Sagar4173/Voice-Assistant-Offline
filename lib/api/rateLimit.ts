/**
 * In-memory abuse protection for the chat endpoints.
 *
 * Scope and honest limits: state lives in the module scope of a single
 * serverless instance. With N warm instances the effective ceiling is N times
 * the configured limit, cold starts and deploys reset every counter, and
 * nothing is shared across regions. It reliably stops one client hammering one
 * warm instance and nothing more. Durable limiting needs a shared store
 * (Upstash/Vercel WAF) or platform rate-limit rules.
 *
 * Quota accounting policy
 * -----------------------
 * - Every request that reaches a route is charged at admission: one window
 *   hit, one daily-quota unit and one in-flight slot. That happens before the
 *   body is read, so a client cannot probe the endpoints for free.
 * - A denied request is charged nothing: the 429 path returns before any
 *   counter moves, so a blocked client cannot extend its own block.
 * - A request rejected *before* any upstream call (malformed JSON, oversized
 *   body, failed validation, missing API key) refunds its daily-quota unit via
 *   `refundDay()`, but keeps its window hit. Client bugs and typos therefore
 *   do not silently drain a legitimate user's daily allowance, while flooding
 *   with malformed bodies is still rate-limited.
 * - A request that reached Gemini keeps its daily charge even if the client
 *   then aborts or the upstream fails: the work may already be billed, and a
 *   cancel/retry loop must not be free.
 * - Both chat endpoints and the health probe share one bucket key per client,
 *   so alternating between them cannot multiply the allowance.
 */

import type { ApiErrorCode } from "./errors";

export interface RateLimitConfig {
  /** Sliding window length in milliseconds. */
  windowMs: number;
  /** Requests allowed per client inside one window. */
  maxRequests: number;
  /** Requests allowed in flight at once per client. */
  maxConcurrent: number;
  /** Requests allowed per client per UTC day. */
  dailyMax: number;
}

export const DEFAULT_RATE_LIMIT: RateLimitConfig = {
  windowMs: 60_000,
  maxRequests: 20,
  maxConcurrent: 4,
  dailyMax: 500,
};

interface Bucket {
  hits: number[];
  concurrent: number;
  dayKey: string;
  dayCount: number;
}

const buckets = new Map<string, Bucket>();

const MAX_BUCKETS = 10_000;

function readInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

/** Reads RATE_LIMIT_* environment variables, falling back to the defaults. */
export function readRateLimitConfig(
  env: Record<string, string | undefined> = process.env,
): RateLimitConfig {
  return {
    windowMs: readInt(env.RATE_LIMIT_WINDOW_MS, DEFAULT_RATE_LIMIT.windowMs),
    maxRequests: readInt(
      env.RATE_LIMIT_MAX_REQUESTS,
      DEFAULT_RATE_LIMIT.maxRequests,
    ),
    maxConcurrent: readInt(
      env.RATE_LIMIT_MAX_CONCURRENT,
      DEFAULT_RATE_LIMIT.maxConcurrent,
    ),
    dailyMax: readInt(env.RATE_LIMIT_DAILY_MAX, DEFAULT_RATE_LIMIT.dailyMax),
  };
}

function dayKeyFor(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function prune(now: number, windowMs: number): void {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [key, bucket] of buckets) {
    const staleHits =
      bucket.hits.length === 0 ||
      bucket.hits[bucket.hits.length - 1] < now - windowMs;
    if (staleHits && bucket.concurrent === 0) buckets.delete(key);
  }
}

export interface RateLimitDecision {
  allowed: boolean;
  errorCode?: ApiErrorCode;
  /** Seconds until the client may retry. */
  retryAfter?: number;
  /** How many of the configured allowance are left. */
  remaining?: number;
  /** Decrements the in-flight counter; safe to call more than once. */
  release: () => void;
  /**
   * Gives the daily-quota unit back for a request rejected before any upstream
   * call. The window hit is kept on purpose. Safe to call more than once, and
   * only for the day it was charged on.
   */
  refundDay: () => void;
}

function deny(
  errorCode: ApiErrorCode,
  retryAfter: number,
): RateLimitDecision {
  return {
    allowed: false,
    errorCode,
    retryAfter,
    release: () => {},
    refundDay: () => {},
  };
}

export function checkRateLimit(
  key: string,
  config: RateLimitConfig = DEFAULT_RATE_LIMIT,
  now: number = Date.now(),
): RateLimitDecision {
  prune(now, config.windowMs);

  const dayKey = dayKeyFor(now);
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { hits: [], concurrent: 0, dayKey, dayCount: 0 };
    buckets.set(key, bucket);
  }

  if (bucket.dayKey !== dayKey) {
    bucket.dayKey = dayKey;
    bucket.dayCount = 0;
  }

  bucket.hits = bucket.hits.filter((hit) => hit > now - config.windowMs);

  if (bucket.dayCount >= config.dailyMax) {
    const midnight = Date.UTC(
      new Date(now).getUTCFullYear(),
      new Date(now).getUTCMonth(),
      new Date(now).getUTCDate() + 1,
    );
    return deny("DAILY_QUOTA_EXCEEDED", Math.max(1, Math.ceil((midnight - now) / 1000)));
  }

  if (bucket.concurrent >= config.maxConcurrent) {
    return deny("CONCURRENCY_LIMITED", 1);
  }

  if (bucket.hits.length >= config.maxRequests) {
    const oldest = bucket.hits[0];
    const retryAfter = Math.max(
      1,
      Math.ceil((oldest + config.windowMs - now) / 1000),
    );
    return deny("RATE_LIMITED", retryAfter);
  }

  bucket.hits.push(now);
  bucket.dayCount += 1;
  bucket.concurrent += 1;

  const liveBucket = bucket;
  let released = false;
  let refunded = false;
  const release = () => {
    if (released) return;
    released = true;
    liveBucket.concurrent = Math.max(0, liveBucket.concurrent - 1);
  };
  const refundDay = () => {
    if (refunded) return;
    refunded = true;
    liveBucket.dayCount = Math.max(0, liveBucket.dayCount - 1);
  };

  return {
    allowed: true,
    remaining: Math.max(0, config.maxRequests - liveBucket.hits.length),
    release,
    refundDay,
  };
}

/** Drops all state. Used by tests and by nothing else. */
export function resetRateLimitState(): void {
  buckets.clear();
}

export function rateLimitStateSize(): number {
  return buckets.size;
}

const DENIAL_COPY: Partial<
  Record<ApiErrorCode, { error: string; message: string }>
> = {
  RATE_LIMITED: {
    error: "Too many requests",
    message: "Too many requests. Please wait a moment and try again.",
  },
  CONCURRENCY_LIMITED: {
    error: "Too many requests",
    message: "A request is already in progress. Please wait for it to finish.",
  },
  DAILY_QUOTA_EXCEEDED: {
    error: "Daily limit reached",
    message: "The daily request limit has been reached. Please try again tomorrow.",
  },
};

/** Turns a denied decision into the shared error envelope's fields. */
export function rateLimitFailure(decision: RateLimitDecision): {
  ok: false;
  status: number;
  error: string;
  errorCode: ApiErrorCode;
  message: string;
} {
  const errorCode = decision.errorCode ?? "RATE_LIMITED";
  const copy = DENIAL_COPY[errorCode] ?? DENIAL_COPY.RATE_LIMITED!;
  return {
    ok: false,
    status: 429,
    error: copy.error,
    errorCode,
    message: copy.message,
  };
}
