import {
  classifyStreamFailure,
  type StreamFailureInfo,
} from "./streamFailure";
import { STREAM_TIMINGS } from "./streamTimings";

export interface StreamCallbacks {
  onToken: (text: string) => void;
  onDone: (fullText: string) => void;
  onError: (error: Error) => void;
}

/** Overrides for the two client-side budgets; both default to STREAM_TIMINGS. */
export interface StreamOptions {
  /** Abort when no frame (data or heartbeat) arrives within this window. */
  idleMs?: number;
  /** Absolute ceiling for the whole answer. */
  overallMs?: number;
}

/**
 * A failed stream with the metadata the caller needs to decide what happens
 * next: whether a second (billable) request is allowed, and what text already
 * arrived and must be kept.
 */
export class StreamingError extends Error {
  readonly info: StreamFailureInfo;
  readonly requestId?: string;

  constructor(info: StreamFailureInfo, requestId?: string) {
    super(info.message);
    this.name = "StreamingError";
    this.info = info;
    this.requestId = requestId;
  }
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: string }).name === "AbortError"
  );
}

/** Normalises anything thrown by the stream path into a failure decision. */
export function toStreamFailure(error: unknown): StreamFailureInfo {
  if (error instanceof StreamingError) return error.info;
  const aborted = isAbortError(error);
  return classifyStreamFailure({ aborted, networkError: !aborted });
}

interface Frame {
  error?: string;
  message?: string;
  errorCode?: string;
  requestId?: string;
  done?: boolean;
  text?: string;
}

/**
 * Streams one answer and reports it through the callbacks. Resolves after
 * exactly one terminal callback (`onDone` or `onError`); it never retries.
 *
 * Timeouts: `idleMs` restarts on every received chunk, heartbeat comments
 * included, so a live-but-slow stream is never cut. `overallMs` is the hard
 * ceiling. Both abort the fetch (which also frees the server's concurrency
 * slot) and are reported as terminal errors with the partial text kept.
 */
export async function sendStreamingMessage(
  message: string,
  history: Array<{ role: string; content: string }>,
  callbacks: StreamCallbacks,
  signal: AbortSignal,
  options: StreamOptions = {},
): Promise<void> {
  const { onToken, onDone, onError } = callbacks;
  const idleMs = options.idleMs ?? STREAM_TIMINGS.clientIdleMs;
  const overallMs = options.overallMs ?? STREAM_TIMINGS.clientOverallMs;

  let fullText = "";
  /** Did the API answer with a Response at all (even an error one)? */
  let receivedResponse = false;
  let settled = false;
  let abortCode: string | undefined;

  const controller = new AbortController();
  const abortWith = (code: string) => {
    if (abortCode || settled) return;
    abortCode = code;
    controller.abort();
  };
  const onExternalAbort = () => abortWith("CLIENT_CANCELLED");

  if (signal.aborted) onExternalAbort();
  else signal.addEventListener("abort", onExternalAbort, { once: true });

  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const armIdle = () => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    if (idleMs <= 0) return;
    idleTimer = setTimeout(() => abortWith("CLIENT_STREAM_IDLE_TIMEOUT"), idleMs);
  };
  const overallTimer =
    overallMs > 0
      ? setTimeout(() => abortWith("CLIENT_STREAM_TIMEOUT"), overallMs)
      : undefined;

  const finish = (error: StreamingError) => {
    if (settled) return;
    settled = true;
    onError(error);
  };
  const complete = (text: string) => {
    if (settled) return;
    settled = true;
    onDone(text);
  };

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let requestId: string | undefined;

  try {
    armIdle();
    const res = await fetch("/api/chat-stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, conversationHistory: history }),
      signal: controller.signal,
    });
    receivedResponse = true;
    requestId = res.headers.get("x-request-id") ?? undefined;

    if (!res.ok) {
      const errBody = await res
        .json()
        .catch(() => ({}) as { message?: string; error?: string; errorCode?: string });
      const info = classifyStreamFailure({
        httpStatus: res.status,
        errorCode: errBody.errorCode,
        networkError: false,
      });
      return finish(new StreamingError(info, errBody.requestId ?? requestId));
    }

    const body = res.body?.getReader();
    if (!body) {
      return finish(
        new StreamingError(
          classifyStreamFailure({ errorCode: "UPSTREAM_EMPTY_RESPONSE" }),
          requestId,
        ),
      );
    }
    reader = body;

    // Bytes are flowing: the frame clock starts now.
    armIdle();

    const decoder = new TextDecoder();
    let buffer = "";

    /**
     * Consumes whole lines from `chunk`, calling the callbacks. Returns
     * "stop" once a terminal frame (done/error) was handled. Comment lines
     * such as the server's `: ping` heartbeat carry no frame and are skipped,
     * as are malformed frames — a bad line must not kill a good stream.
     */
    const consume = (chunk: string): "stop" | "continue" => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
        if (!line || line.startsWith(":") || !line.startsWith("data:")) continue;

        let data: Frame;
        try {
          data = JSON.parse(line.slice(5).trimStart()) as Frame;
        } catch {
          continue;
        }

        if (data.error) {
          const info = classifyStreamFailure({
            errorCode: data.errorCode,
            partialText: fullText,
          });
          // Keep what already arrived: the caller shows the partial answer
          // instead of paying for a second Gemini request.
          finish(new StreamingError(info, data.requestId ?? requestId));
          return "stop";
        }
        if (data.done) {
          complete(fullText);
          return "stop";
        }
        if (data.text) {
          fullText += data.text;
          onToken(data.text);
        }
      }
      return "continue";
    };

    while (!settled) {
      const { done, value } = await reader.read();
      if (done) break;
      // Any byte, heartbeat comment included, proves the connection is alive.
      armIdle();
      if (value && consume(decoder.decode(value, { stream: true })) === "stop") {
        break;
      }
    }

    if (!settled) {
      // Flush a trailing partial frame (a stream may end without its newline).
      const tail = decoder.decode();
      if (tail) consume(tail);
    }

    if (!settled) {
      // The body closed without a `done` frame: the answer is incomplete even
      // though nothing threw. Never treat that as a finished answer.
      const info = classifyStreamFailure({
        errorCode: fullText ? "STREAM_TRUNCATED" : "STREAM_INTERRUPTED",
        partialText: fullText,
      });
      finish(new StreamingError(info, requestId));
    }
  } catch (err) {
    if (settled) return;

    if (abortCode) {
      // Our own timer or the user's stop. Partial text is kept either way.
      finish(
        new StreamingError(
          classifyStreamFailure({
            aborted: true,
            errorCode: abortCode,
            partialText: fullText,
          }),
          requestId,
        ),
      );
    } else if (isAbortError(err) && !receivedResponse) {
      // Someone else aborted before headers arrived.
      finish(
        new StreamingError(
          classifyStreamFailure({
            aborted: true,
            errorCode: "CLIENT_CANCELLED",
            partialText: fullText,
          }),
          requestId,
        ),
      );
    } else if (!receivedResponse) {
      // `fetch` itself threw: the request never reached our API, so no
      // upstream call can have been billed. The only retryable case.
      finish(
        new StreamingError(
          classifyStreamFailure({
            networkError: true,
            partialText: fullText,
          }),
          requestId,
        ),
      );
    } else {
      // The connection died after the API accepted the request: Gemini may
      // have run, so this is surfaced, never retried.
      finish(
        new StreamingError(
          classifyStreamFailure({
            errorCode: fullText ? "STREAM_TRUNCATED" : "STREAM_INTERRUPTED",
            partialText: fullText,
          }),
          requestId,
        ),
      );
    }
  } finally {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    if (overallTimer !== undefined) clearTimeout(overallTimer);
    signal.removeEventListener("abort", onExternalAbort);

    if (reader) {
      // Stop the body so the browser can reuse the connection, then hand the
      // lock back. Both are no-ops when the stream already finished.
      try {
        await reader.cancel();
      } catch {
        /* already closed or locked elsewhere */
      }
      try {
        reader.releaseLock();
      } catch {
        /* released by cancel */
      }
    }
  }
}
