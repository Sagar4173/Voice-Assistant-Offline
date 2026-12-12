/**
 * Single error envelope for every JSON response produced by the API routes.
 *
 * Backwards compatibility: `error`, `message` and the numeric `code` keep the
 * shapes the existing client reads. `errorCode` is new and machine-readable.
 * Upstream detail (Gemini's own error text) is never copied into `message`; it
 * is logged server-side together with the request id.
 */

export type ApiErrorCode =
  | "METHOD_NOT_ALLOWED"
  | "FORBIDDEN_ORIGIN"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_JSON"
  | "INVALID_BODY"
  | "INVALID_MESSAGE"
  | "MESSAGE_TOO_LONG"
  | "INVALID_HISTORY"
  | "INVALID_HISTORY_ENTRY"
  | "HISTORY_TOO_LONG"
  | "HISTORY_ENTRY_TOO_LONG"
  | "CONVERSATION_TOO_LONG"
  | "RATE_LIMITED"
  | "CONCURRENCY_LIMITED"
  | "DAILY_QUOTA_EXCEEDED"
  | "AI_CONFIG_MISSING"
  | "UPSTREAM_INVALID_REQUEST"
  | "UPSTREAM_AUTH"
  | "UPSTREAM_RATE_LIMITED"
  | "UPSTREAM_UNAVAILABLE"
  | "UPSTREAM_TIMEOUT"
  | "UPSTREAM_EMPTY_RESPONSE"
  | "REQUEST_CANCELLED"
  | "INTERNAL_ERROR";

export interface ApiErrorBody {
  /** Short human category, unchanged from the previous contract. */
  error: string;
  /** Human-readable detail safe to show to the user. */
  message: string;
  /** HTTP status, duplicated for backwards compatibility. */
  code: number;
  /** Machine-readable identifier for this failure. */
  errorCode: ApiErrorCode;
  /** Correlates this response with the server log line. */
  requestId: string;
  /** Seconds the client should wait before retrying (429 responses). */
  retryAfter?: number;
}

/** The subset of NextApiResponse the helpers need, so tests can drive them. */
export interface ApiResponseLike {
  status(code: number): ApiResponseLike;
  json(body: unknown): unknown;
  setHeader(name: string, value: string | number | readonly string[]): unknown;
  end(chunk?: string): unknown;
  write?(chunk: string): boolean;
}

export interface ApiErrorInput {
  status: number;
  error: string;
  errorCode: ApiErrorCode;
  message: string;
  requestId: string;
  retryAfter?: number;
  headers?: Record<string, string>;
}

export function createApiErrorBody(input: ApiErrorInput): ApiErrorBody {
  const body: ApiErrorBody = {
    error: input.error,
    message: input.message,
    code: input.status,
    errorCode: input.errorCode,
    requestId: input.requestId,
  };
  if (typeof input.retryAfter === "number") {
    body.retryAfter = input.retryAfter;
  }
  return body;
}

export function sendError(
  res: ApiResponseLike,
  input: ApiErrorInput,
): ApiErrorBody {
  const body = createApiErrorBody(input);
  res.setHeader("X-Request-Id", input.requestId);
  res.setHeader("Cache-Control", "no-store");
  if (typeof input.retryAfter === "number") {
    res.setHeader("Retry-After", String(input.retryAfter));
  }
  if (input.headers) {
    for (const [name, value] of Object.entries(input.headers)) {
      res.setHeader(name, value);
    }
  }
  res.status(input.status).json(body);
  return body;
}
