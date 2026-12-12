import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const {
  sendStreamingMessage,
  StreamingError,
} = load("utils/sendStreamingMessage.js");

const encoder = new TextEncoder();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function frame(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/**
 * A scripted SSE body. Each step is one pull:
 *   { text }            enqueue bytes
 *   { waitMs }          wait, then continue with the next step
 *   { error }           error the stream (a read failure)
 *   { close: true }     close the stream
 * A pending pull rejects with AbortError when the request signal aborts, which
 * is how a real `fetch` body behaves.
 */
function scriptedStream(steps, signal) {
  let index = 0;
  const abortableWait = (ms) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      function onAbort() {
        clearTimeout(timer);
        const err = new Error("aborted");
        err.name = "AbortError";
        reject(err);
      }
      if (signal?.aborted) return onAbort();
      signal?.addEventListener("abort", onAbort, { once: true });
    });

  return new ReadableStream({
    async pull(controller) {
      const step = steps[index];
      if (step === undefined) {
        controller.close();
        return;
      }
      index += 1;

      if (step.waitMs) await abortableWait(step.waitMs);
      if (signal?.aborted) {
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      }
      if (step.error) {
        controller.error(step.error);
        return;
      }
      if (step.close) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(step.text));
    },
  });
}

/** Installs a fetch stub; returns the recorded calls and a restore function. */
function stubFetch(makeResponse) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return makeResponse(init, calls.length);
  };
  return {
    calls,
    restore() {
      globalThis.fetch = original;
    },
  };
}

function collect() {
  const events = [];
  let text = "";
  const callbacks = {
    onToken: (chunk) => {
      events.push(["token", chunk]);
      text += chunk;
    },
    onDone: (fullText) => events.push(["done", fullText]),
    onError: (err) => events.push(["error", err]),
  };
  return { events, callbacks, text: () => text };
}

async function run(steps, options = {}) {
  const controller = new AbortController();
  const sink = collect();
  const stub = stubFetch(
    // The body is tied to the signal the module actually passed to fetch,
    // exactly like a real fetch body.
    (init) =>
      new Response(scriptedStream(steps, init.signal), {
        status: options.status ?? 200,
        headers: { "x-request-id": "req-1" },
      }),
  );
  try {
    await sendStreamingMessage(
      "hello",
      [],
      sink.callbacks,
      options.signal ?? controller.signal,
      options,
    );
  } finally {
    stub.restore();
  }
  return { ...sink, calls: stub.calls };
}

function errorOf(events) {
  const entry = events.find(([kind]) => kind === "error");
  assert.ok(entry, "expected an onError callback");
  assert.ok(entry[1] instanceof StreamingError, "error must be a StreamingError");
  return entry[1];
}

test("stream client: tokens arrive in order and done reports the full text", async () => {
  const { events, calls } = await run([
    { text: frame({ text: "Hel" }) },
    { text: frame({ text: "lo" }) },
    { text: frame({ done: true }) },
  ]);

  assert.deepEqual(events, [
    ["token", "Hel"],
    ["token", "lo"],
    ["done", "Hello"],
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/chat-stream");
});

test("stream client: a heartbeat comment never becomes assistant text", async () => {
  const { events, calls } = await run([
    { text: ": ping\n\n" },
    { text: frame({ text: "Hi" }) },
    { text: ": ping\n\n" },
    { text: frame({ done: true }) },
  ]);

  assert.deepEqual(events, [
    ["token", "Hi"],
    ["done", "Hi"],
  ]);
  assert.equal(calls.length, 1);
});

test("stream client: heartbeats keep a slow stream alive past the idle window", async () => {
  const steps = [];
  for (let i = 0; i < 6; i += 1) {
    steps.push({ waitMs: 40 });
    steps.push({ text: ": ping\n\n" });
  }
  steps.push({ text: frame({ text: "late" }) });
  steps.push({ text: frame({ done: true }) });

  // 240ms of silence overall, idle window 80ms: without heartbeat resets the
  // request would be aborted before the first token.
  const { events } = await run(steps, { idleMs: 80, overallMs: 4000 });
  assert.deepEqual(events, [
    ["token", "late"],
    ["done", "late"],
  ]);
});

test("stream client: idle timeout fires when nothing at all arrives", async () => {
  const { events, calls } = await run([{ waitMs: 200 }, { close: true }], {
    idleMs: 40,
    overallMs: 4000,
  });

  const error = errorOf(events);
  assert.equal(error.info.errorCode, "CLIENT_STREAM_IDLE_TIMEOUT");
  assert.equal(error.info.retryable, false);
  assert.equal(error.info.partialText, "");
  assert.match(error.message, /stopped responding/);
  assert.equal(calls.length, 1);
});

test("stream client: overall cap stops a stream that keeps trickling", async () => {
  const steps = [];
  for (let i = 0; i < 20; i += 1) {
    steps.push({ waitMs: 30 });
    steps.push({ text: frame({ text: "x" }) });
  }
  const { events, calls } = await run(steps, { idleMs: 500, overallMs: 120 });

  const error = errorOf(events);
  assert.equal(error.info.errorCode, "CLIENT_STREAM_TIMEOUT");
  assert.equal(error.info.retryable, false);
  assert.ok(error.info.partialText.length > 0, "partial text must be kept");
  assert.equal(calls.length, 1);
});

test("stream client: a user stop keeps partial text and is never retried", async () => {
  const controller = new AbortController();
  const sink = collect();
  const stub = stubFetch(
    (init) =>
      new Response(
        scriptedStream(
          [
            { text: frame({ text: "Partial" }) },
            { waitMs: 1000 },
            { close: true },
          ],
          init.signal,
        ),
        { status: 200 },
      ),
  );

  try {
    const promise = sendStreamingMessage("hi", [], sink.callbacks, controller.signal, {
      idleMs: 4000,
      overallMs: 8000,
    });
    await sleep(30);
    controller.abort();
    await promise;
  } finally {
    stub.restore();
  }

  assert.equal(sink.events[0][0], "token");
  const error = errorOf(sink.events);
  assert.equal(error.info.errorCode, "CLIENT_CANCELLED");
  assert.equal(error.info.partialText, "Partial");
  assert.equal(error.info.retryable, false);
  assert.match(error.message, /stopped/);
});

test("stream client: a body that closes without done is truncated, not complete", async () => {
  const { events, calls } = await run([
    { text: frame({ text: "Half an ans" }) },
    { close: true },
  ]);

  const error = errorOf(events);
  assert.equal(error.info.errorCode, "STREAM_TRUNCATED");
  assert.equal(error.info.partialText, "Half an ans");
  assert.equal(error.info.retryable, false);
  assert.equal(calls.length, 1);
  assert.equal(
    events.filter(([kind]) => kind === "done").length,
    0,
    "a truncated stream must never report done",
  );
});

test("stream client: a body with no frames is reported, never retried", async () => {
  const { events, calls } = await run([{ close: true }]);

  const error = errorOf(events);
  assert.equal(error.info.errorCode, "STREAM_INTERRUPTED");
  assert.equal(error.info.retryable, false);
  assert.equal(calls.length, 1);
});

test("stream client: a read failure after tokens keeps the text (cost guard)", async () => {
  const { events, calls } = await run([
    { text: frame({ text: "Paid for this" }) },
    { error: new TypeError("network died") },
  ]);

  const error = errorOf(events);
  assert.equal(error.info.partialText, "Paid for this");
  assert.equal(error.info.retryable, false, "never re-ask once text arrived");
  assert.equal(error.info.errorCode, "STREAM_TRUNCATED");
  assert.equal(calls.length, 1, "the client must not issue a second request");
});

test("stream client: fetch failing before any response is the only retryable case", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    throw new TypeError("Failed to fetch");
  };
  const sink = collect();
  try {
    await sendStreamingMessage("hi", [], sink.callbacks, new AbortController().signal);
  } finally {
    globalThis.fetch = original;
  }

  const error = errorOf(sink.events);
  assert.equal(error.info.retryable, true);
  assert.equal(error.info.partialText, "");
  assert.equal(calls.length, 1, "the decision is the caller's; no internal retry");
});

test("stream client: a malformed frame is skipped and the stream continues", async () => {
  const { events } = await run([
    { text: "data: {not json}\n\n" },
    { text: frame({ text: "ok" }) },
    { text: frame({ done: true }) },
  ]);

  assert.deepEqual(events, [
    ["token", "ok"],
    ["done", "ok"],
  ]);
});

test("stream client: frames split across chunks are reassembled", async () => {
  const whole = frame({ text: "split" });
  const { events } = await run([
    { text: whole.slice(0, 12) },
    { text: whole.slice(12) },
    { text: frame({ done: true }) },
  ]);

  assert.deepEqual(events, [
    ["token", "split"],
    ["done", "split"],
  ]);
});

test("stream client: a multibyte character split across chunks decodes correctly", async () => {
  const text = "héllo 🎧";
  const bytes = encoder.encode(
    frame({ text }) + frame({ done: true }),
  );
  const emojiAt = Buffer.from(bytes).indexOf(Buffer.from(encoder.encode("🎧")));
  const cut = emojiAt + 2; // inside the four-byte emoji
  let index = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (index === 0) {
        controller.enqueue(bytes.slice(0, cut));
        index += 1;
        return;
      }
      if (index === 1) {
        controller.enqueue(bytes.slice(cut));
        index += 1;
        return;
      }
      controller.close();
    },
  });

  const sink = collect();
  const stub = stubFetch(() => new Response(body, { status: 200 }));
  try {
    await sendStreamingMessage("hi", [], sink.callbacks, new AbortController().signal);
  } finally {
    stub.restore();
  }

  assert.deepEqual(sink.events, [["token", "héllo 🎧"], ["done", "héllo 🎧"]]);
});

test("stream client: CRLF line endings are accepted", async () => {
  const { events } = await run([
    { text: `data: ${JSON.stringify({ text: "crlf" })}\r\n\r\n` },
    { text: `data: ${JSON.stringify({ done: true })}\r\n\r\n` },
  ]);

  assert.deepEqual(events, [
    ["token", "crlf"],
    ["done", "crlf"],
  ]);
});

test("stream client: an HTTP error envelope maps to the server's code", async () => {
  const stub = stubFetch(
    () =>
      new Response(
        JSON.stringify({
          error: "Too many requests",
          message: "Too many requests. Please wait.",
          code: 429,
          errorCode: "RATE_LIMITED",
          requestId: "req-9",
        }),
        { status: 429, headers: { "content-type": "application/json", "x-request-id": "hdr-9" } },
      ),
  );
  const sink = collect();
  try {
    await sendStreamingMessage("hi", [], sink.callbacks, new AbortController().signal);
  } finally {
    stub.restore();
  }

  const error = errorOf(sink.events);
  assert.equal(error.info.errorCode, "RATE_LIMITED");
  assert.equal(error.info.retryable, false);
  assert.equal(error.requestId, "req-9");
});

test("stream client: an upstream 5xx stays retryable for the caller to decide", async () => {
  const stub = stubFetch(
    () =>
      new Response(
        JSON.stringify({ error: "Upstream unavailable", errorCode: "UPSTREAM_UNAVAILABLE" }),
        { status: 500, headers: { "content-type": "application/json" } },
      ),
  );
  const sink = collect();
  try {
    await sendStreamingMessage("hi", [], sink.callbacks, new AbortController().signal);
  } finally {
    stub.restore();
  }

  const error = errorOf(sink.events);
  assert.equal(error.info.errorCode, "UPSTREAM_UNAVAILABLE");
  assert.equal(error.info.retryable, true);
});

test("stream client: the error frame ends the stream and keeps partial text", async () => {
  const { events, calls } = await run([
    { text: frame({ text: "before" }) },
    { text: frame({ error: "upstream", errorCode: "UPSTREAM_UNAVAILABLE", requestId: "req-2" }) },
    { text: frame({ done: true }) },
  ]);

  const error = errorOf(events);
  assert.equal(error.info.partialText, "before");
  assert.equal(error.info.retryable, false);
  assert.equal(calls.length, 1);
  assert.equal(events.filter(([kind]) => kind === "done").length, 0);
});

test("stream client: the reader is released on every exit path", async () => {
  for (const steps of [
    [frame({ text: "a" }), frame({ done: true })],
    [frame({ text: "a" }), { close: true }],
    [{ error: new TypeError("boom") }],
  ].map((list) => list.map((item) => (typeof item === "string" ? { text: item } : item)))) {
    let body;
    const stub = stubFetch(() => {
      body = scriptedStream(steps);
      return new Response(body, { status: 200 });
    });
    const sink = collect();
    try {
      await sendStreamingMessage("hi", [], sink.callbacks, new AbortController().signal, {
        idleMs: 5000,
        overallMs: 5000,
      });
    } finally {
      stub.restore();
    }
    assert.equal(body.locked, false, "the stream must be unlocked after the call");
  }
});

test("stream client: exactly one fetch is issued for every failure mode", async () => {
  const scenarios = [
    ["done", [frame({ text: "a" }), frame({ done: true })]],
    ["truncated", [frame({ text: "a" }), { close: true }]],
    ["empty", [{ close: true }]],
    ["read failure", [frame({ text: "a" }), { error: new TypeError("x") }]],
    ["error frame", [frame({ error: "x", errorCode: "UPSTREAM_UNAVAILABLE" })]],
  ];

  for (const [name, raw] of scenarios) {
    const steps = raw.map((item) => (typeof item === "string" ? { text: item } : item));
    const { calls } = await run(steps, { idleMs: 2000, overallMs: 4000 });
    assert.equal(calls.length, 1, `${name}: expected exactly one request`);
  }
});
