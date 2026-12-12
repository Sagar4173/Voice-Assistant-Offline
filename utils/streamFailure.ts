/**
 * Decides what a failed streaming attempt should do next, without any DOM or
 * React dependency so it can be unit tested directly.
 *
 * The rule that matters for cost: a second, non-streaming Gemini request is
 * only allowed when the first attempt provably did no billable upstream work.
 * An empty answer, a timeout, a rate limit or a client abort all mean Gemini
 * either already ran or was told to stop, so they are surfaced instead of
 * retried.
 */

export interface StreamFailureInput {
  /** Text already received before the failure. */
  partialText?: string;
  /** The client-side timeout or user cancel fired. */
  aborted?: boolean;
  /** `fetch` itself threw; the request never reached our API. */
  networkError?: boolean;
  /** HTTP status when the API answered with JSON instead of a stream. */
  httpStatus?: number;
  /** Machine-readable code from the error envelope or error frame. */
  errorCode?: string;
}

export interface StreamFailureInfo {
  /** Safe to show to the user. */
  message: string;
  /** May the caller fall back to a second (billable) Gemini request? */
  retryable: boolean;
  /** Text worth keeping; empty when nothing arrived. */
  partialText: string;
  errorCode?: string;
}

const MESSAGES: Record<string, string> = {
  RATE_LIMITED: "Too many requests. Please wait a moment and try again.",
  CONCURRENCY_LIMITED: "Another request is still running. Please wait a moment.",
  DAILY_QUOTA_EXCEEDED: "The daily request limit has been reached.",
  UPSTREAM_RATE_LIMITED: "The assistant is busy. Please try again shortly.",
  UPSTREAM_TIMEOUT: "The assistant took too long to respond.",
  UPSTREAM_EMPTY_RESPONSE: "The assistant returned an empty response.",
  UPSTREAM_AUTH: "The assistant is not configured correctly.",
  UPSTREAM_INVALID_REQUEST: "The assistant rejected this request.",
  REQUEST_CANCELLED: "The request was cancelled.",
  FORBIDDEN_ORIGIN: "This request was blocked for security reasons.",
  STREAM_TRUNCATED: "The connection closed before the answer finished.",
  STREAM_INTERRUPTED: "The connection to the assistant was lost.",
  CLIENT_STREAM_IDLE_TIMEOUT: "The assistant stopped responding.",
  CLIENT_STREAM_TIMEOUT: "The assistant took too long to answer.",
};

export function classifyStreamFailure(
  input: StreamFailureInput,
): StreamFailureInfo {
  const partialText = input.partialText ?? "";
  const errorCode = input.errorCode;

  // The user pressed stop: say so, keep whatever already arrived, and never
  // continue or re-ask. Checked before the generic abort branch so a
  // deliberate stop is not reported as a timeout.
  if (errorCode === "CLIENT_CANCELLED") {
    return {
      message: partialText
        ? "Generation stopped; showing the partial answer."
        : "Generation stopped.",
      retryable: false,
      partialText,
      errorCode,
    };
  }

  // Partial text means Gemini ran and produced something: keep it, never
  // re-ask the model.
  if (partialText) {
    return {
      message: "The response was interrupted; showing the partial answer.",
      retryable: false,
      partialText,
      errorCode,
    };
  }

  if (input.aborted) {
    return {
      // A specific client code (idle/overall timeout) explains itself; any
      // other abort keeps the generic wording.
      message:
        (errorCode && MESSAGES[errorCode]) ||
        "The request was cancelled or timed out.",
      retryable: false,
      partialText: "",
      errorCode,
    };
  }

  // No response object at all: the request never reached the API, so no
  // upstream call can have been billed.
  if (input.networkError) {
    return {
      message: "Could not reach the assistant.",
      retryable: true,
      partialText: "",
      errorCode,
    };
  }

  // Gemini could not be reached; it produced no completion to bill.
  if (input.httpStatus !== undefined && input.httpStatus >= 500) {
    if (errorCode === "UPSTREAM_UNAVAILABLE") {
      return {
        message: "The assistant is unavailable. Trying again.",
        retryable: true,
        partialText: "",
        errorCode,
      };
    }
  }

  return {
    message:
      (errorCode && MESSAGES[errorCode]) ||
      "The assistant could not answer this request.",
    retryable: false,
    partialText: "",
    errorCode,
  };
}
