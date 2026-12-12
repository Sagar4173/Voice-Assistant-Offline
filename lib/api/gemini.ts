/**
 * One place for everything that talks to Gemini: model choice, system prompt,
 * generation config, request building and the model-fallback loop. Both
 * `/api/chat` and `/api/chat-stream` use this module so their contracts cannot
 * drift apart.
 *
 * Upstream error text is never returned to the caller; it stays in
 * `UpstreamFailure` for the route to log alongside the request id.
 */

import type { ApiErrorCode } from "./errors";
import type { ChatPayload } from "./validate";
import type { RequestFailure } from "./request";

/** Tried in order: the next model covers 429 (quota) and 404 (retired model). */
export const GEMINI_MODELS = [
  "gemini-3.5-flash",
  "gemini-3-flash-preview",
] as const;

export type GeminiModel = (typeof GEMINI_MODELS)[number];

/** The model the health check and any single-model call should use. */
export const PRIMARY_MODEL: GeminiModel = GEMINI_MODELS[0];

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/** Statuses that mean "this model cannot serve us", so try the next one. */
const FALLBACK_STATUSES = new Set([404, 429]);

/** Default deadline for one upstream Gemini request, headers included. */
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 30_000;
/** Default longest gap tolerated between two streamed frames. */
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 20_000;
/** Default ceiling for a whole streamed response. */
export const DEFAULT_STREAM_MAX_MS = 120_000;

function readPositiveInt(
  value: string | undefined,
  fallback: number,
): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Reads the GEMINI_* timeout environment variables. */
export function readUpstreamTimeouts(
  env: Record<string, string | undefined> = process.env,
): { requestMs: number; streamIdleMs: number; streamMaxMs: number } {
  return {
    requestMs: readPositiveInt(
      env.GEMINI_TIMEOUT_MS,
      DEFAULT_UPSTREAM_TIMEOUT_MS,
    ),
    streamIdleMs: readPositiveInt(
      env.GEMINI_STREAM_IDLE_TIMEOUT_MS,
      DEFAULT_STREAM_IDLE_TIMEOUT_MS,
    ),
    streamMaxMs: readPositiveInt(
      env.GEMINI_STREAM_MAX_MS,
      DEFAULT_STREAM_MAX_MS,
    ),
  };
}

/* ------------------------------------------------------------------ *
 * Upstream guards: one deadline, one cancellation path
 * ------------------------------------------------------------------ */

/**
 * Ties an upstream call to a deadline and to the client connection.
 *
 * `signal` aborts on either; `timedOut()` and `cancelled()` tell the two
 * apart so a timeout can be reported to the user while a client abort is
 * simply allowed to end, and so neither is ever retried automatically.
 */
export interface UpstreamGuard {
  signal: AbortSignal;
  /** The deadline fired. */
  timedOut: () => boolean;
  /** The client (or caller) cancelled; never followed by a retry. */
  cancelled: () => boolean;
  /** Cancel the operation now. */
  abort: () => void;
  /** Clears the timer and detaches listeners. Always call in `finally`. */
  dispose: () => void;
}

export function createUpstreamGuard(
  source: AbortSignal | undefined,
  timeoutMs: number,
): UpstreamGuard {
  const controller = new AbortController();
  let timedOut = false;
  let disposed = false;

  const abortNow = () => {
    if (!controller.signal.aborted) controller.abort();
  };
  const onSourceAbort = () => {
    if (!disposed) abortNow();
  };

  if (source) {
    if (source.aborted) onSourceAbort();
    else source.addEventListener("abort", onSourceAbort, { once: true });
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          if (disposed) return;
          timedOut = true;
          abortNow();
        }, timeoutMs)
      : undefined;

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cancelled: () => controller.signal.aborted && !timedOut,
    abort: () => {
      if (!disposed) abortNow();
    },
    dispose: () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      source?.removeEventListener("abort", onSourceAbort);
    },
  };
}

export const SYSTEM_PROMPT = `You are a helpful, friendly, and knowledgeable AI voice assistant. Follow these rules:

1. ALWAYS give complete, accurate, and detailed answers. Never cut off mid-sentence.
2. Answer ANY question the user asks — general knowledge, coding, math, science, history, current events, advice, creative writing, etc.
3. Use clear formatting: use **bold** for emphasis, bullet points with - for lists, and \`code\` for technical terms.
4. Keep responses conversational but informative. Aim for 2-4 paragraphs for detailed questions, 1-2 sentences for simple ones.
5. If the user greets you ("hi", "hello"), respond warmly and ask how you can help.
6. If you don't know something, say so honestly rather than making up information.
7. Use numbered lists (1. 2. 3.) for step-by-step instructions.
8. For code questions, wrap code in triple backticks with the language name.`;

export const GENERATION_CONFIG = {
  temperature: 0.7,
  topK: 40,
  topP: 0.95,
  maxOutputTokens: 2048,
} as const;

export interface GeminiContent {
  role: "user" | "model";
  parts: Array<{ text: string }>;
}

export function generateUrl(model: GeminiModel): string {
  return `${API_BASE}/${model}:generateContent`;
}

export function streamUrl(model: GeminiModel): string {
  return `${API_BASE}/${model}:streamGenerateContent?alt=sse`;
}

export function buildContents(payload: ChatPayload): GeminiContent[] {
  const contents: GeminiContent[] = payload.conversationHistory.map(
    (entry) => ({
      role: entry.role === "user" ? "user" : "model",
      parts: [{ text: entry.content }],
    }),
  );
  contents.push({ role: "user", parts: [{ text: payload.message }] });
  return contents;
}

/** The JSON body sent upstream, identical for both endpoints. */
export function buildRequestBody(payload: ChatPayload): string {
  return JSON.stringify({
    contents: buildContents(payload),
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    generationConfig: GENERATION_CONFIG,
  });
}

/** Pulls the assistant text out of a `generateContent` or SSE frame payload. */
export function extractText(payload: unknown): string {
  const candidates = (payload as { candidates?: unknown })?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return "";
  const parts = (candidates[0] as { content?: { parts?: unknown } })?.content
    ?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) => {
      const text = (part as { text?: unknown })?.text;
      return typeof text === "string" ? text : "";
    })
    .join("");
}

export interface UpstreamSuccess {
  ok: true;
  response: Response;
  model: GeminiModel;
}

export interface UpstreamFailure {
  ok: false;
  error: string;
  errorCode: ApiErrorCode;
  message: string;
  /** Present when Gemini answered with an error status. */
  upstreamStatus?: number;
  /** Raw upstream body, for the server log only. */
  detail?: unknown;
}

type FetchLike = typeof fetch;

export interface RequestGeminiOptions {
  apiKey: string;
  body: string;
  stream?: boolean;
  models?: readonly GeminiModel[];
  fetchImpl?: FetchLike;
  /** Caller-owned guard; the route then also uses it while reading the body. */
  guard?: UpstreamGuard;
  /** Convenience when no guard is passed; also used for body reads. */
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Sends the request, falling through the model list on 404/429. Returns the
 * first OK response, otherwise a failure descriptor — never throws for HTTP or
 * network problems, so routes can map one shape onto the error contract.
 */
export async function requestGemini(
  options: RequestGeminiOptions,
): Promise<UpstreamSuccess | UpstreamFailure> {
  const {
    apiKey,
    body,
    stream = false,
    models = GEMINI_MODELS,
    fetchImpl = fetch,
  } = options;

  const ownsGuard =
    !options.guard && (options.signal !== undefined || options.timeoutMs !== undefined);
  const guard =
    options.guard ??
    (ownsGuard
      ? createUpstreamGuard(
          options.signal,
          options.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS,
        )
      : undefined);

  let lastFailure: UpstreamFailure | undefined;

  try {
    for (const model of models) {
      // A cancelled or timed-out request never starts another model attempt:
      // that would both delay the user and bill a second Gemini call.
      if (guard?.timedOut()) return TIMEOUT_FAILURE;
      if (guard?.signal.aborted) return CANCELLED_FAILURE;

      const url = stream ? streamUrl(model) : generateUrl(model);

      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body,
          signal: guard?.signal,
        });
      } catch (error) {
        if (guard?.timedOut()) return TIMEOUT_FAILURE;
        if (guard?.signal.aborted) return CANCELLED_FAILURE;
        return {
          ok: false,
          error: "Service unavailable",
          errorCode: "UPSTREAM_UNAVAILABLE",
          message: "Unable to connect to AI service. Please try again.",
          detail: error,
        };
      }

      if (response.ok) return { ok: true, response, model };

      if (guard?.timedOut()) return TIMEOUT_FAILURE;
      if (guard?.signal.aborted) return CANCELLED_FAILURE;

      const detail = await response.json().catch(() => undefined);
      lastFailure = mapUpstreamFailure(response.status, detail);

      if (FALLBACK_STATUSES.has(response.status)) continue;
      return lastFailure;
    }
  } finally {
    // The caller owns the guard when it passed one; it still needs the signal
    // alive to read the body after this returns.
    if (ownsGuard) guard?.dispose();
  }

  return (
    lastFailure ?? {
      ok: false,
      error: "Service unavailable",
      errorCode: "UPSTREAM_UNAVAILABLE",
      message: "Unable to connect to AI service. Please try again.",
    }
  );
}

/** Maps a Gemini HTTP status onto our sanitised error contract. */
export function mapUpstreamFailure(
  status: number,
  detail?: unknown,
): UpstreamFailure {
  if (status === 400) {
    return {
      ok: false,
      error: "Invalid request",
      errorCode: "UPSTREAM_INVALID_REQUEST",
      message: "The AI service rejected this request.",
      upstreamStatus: status,
      detail,
    };
  }
  if (status === 401 || status === 403) {
    return {
      ok: false,
      error: "Authentication error",
      errorCode: "UPSTREAM_AUTH",
      message: "Invalid API key or insufficient permissions.",
      upstreamStatus: status,
      detail,
    };
  }
  if (status === 429) {
    return {
      ok: false,
      error: "Rate limit exceeded",
      errorCode: "UPSTREAM_RATE_LIMITED",
      message: "Too many requests. Please try again later.",
      upstreamStatus: status,
      detail,
    };
  }
  return {
    ok: false,
    error: "Service unavailable",
    errorCode: "UPSTREAM_UNAVAILABLE",
    message: "Unable to connect to AI service. Please try again.",
    upstreamStatus: status,
    detail,
  };
}

/** Translates a Gemini failure descriptor into our error envelope shape. */
export function toFailure(failure: UpstreamFailure): RequestFailure {
  const status =
    failure.errorCode === "UPSTREAM_TIMEOUT"
      ? 504
      : failure.errorCode === "REQUEST_CANCELLED"
        ? 499
        : failure.upstreamStatus === 400
          ? 400
          : failure.upstreamStatus === 401 || failure.upstreamStatus === 403
            ? 403
            : failure.upstreamStatus === 429
              ? 429
              : 502;
  return {
    ok: false,
    status,
    error: failure.error,
    errorCode: failure.errorCode,
    message: failure.message,
  };
}

/** The deadline fired before Gemini finished. Never retried automatically. */
export const TIMEOUT_FAILURE: UpstreamFailure = {
  ok: false,
  error: "Gateway timeout",
  errorCode: "UPSTREAM_TIMEOUT",
  message: "The AI service took too long to respond. Please try again.",
};

/** The client went away. End the request quietly; never retry. */
export const CANCELLED_FAILURE: UpstreamFailure = {
  ok: false,
  error: "Request cancelled",
  errorCode: "REQUEST_CANCELLED",
  message: "The request was cancelled.",
};

export function isCancelled(failure: UpstreamFailure): boolean {
  return failure.errorCode === "REQUEST_CANCELLED";
}

export const EMPTY_RESPONSE_FAILURE: UpstreamFailure = {
  ok: false,
  error: "AI response error",
  errorCode: "UPSTREAM_EMPTY_RESPONSE",
  message: "No response received from AI service",
};

export const CONFIG_MISSING_FAILURE: Omit<UpstreamFailure, "ok"> = {
  error: "Configuration error",
  errorCode: "AI_CONFIG_MISSING",
  message: "Gemini API key is not configured",
};
