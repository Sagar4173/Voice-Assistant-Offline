import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const { LIMITS, validateChatPayload, charLength, payloadByteLength } = load(
  "lib/api/validate.js",
);

test("rejects a body that is not a plain object", () => {
  for (const raw of [null, undefined, "hi", 42, [1, 2]]) {
    const result = validateChatPayload(raw);
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.equal(result.errorCode, "INVALID_BODY");
  }
});

test("rejects unknown top-level fields", () => {
  const result = validateChatPayload({ message: "hi", model: "x" });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "INVALID_BODY");
  assert.match(result.message, /Unexpected field "model"/);
});

test("rejects a missing, non-string or blank message", () => {
  for (const payload of [{}, { message: 7 }, { message: "   " }, { message: "\n\t" }]) {
    const result = validateChatPayload(payload);
    assert.equal(result.ok, false);
    assert.equal(result.errorCode, "INVALID_MESSAGE");
    assert.equal(result.status, 400);
  }
});

test("trims the accepted message and defaults history to []", () => {
  const result = validateChatPayload({ message: "  hello  " });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { message: "hello", conversationHistory: [] });
});

test("accepts a message of exactly maxMessageChars and rejects one more", () => {
  const atLimit = "a".repeat(LIMITS.maxMessageChars);
  assert.equal(validateChatPayload({ message: atLimit }).ok, true);

  const overLimit = validateChatPayload({ message: "a".repeat(LIMITS.maxMessageChars + 1) });
  assert.equal(overLimit.ok, false);
  assert.equal(overLimit.status, 413);
  assert.equal(overLimit.errorCode, "MESSAGE_TOO_LONG");
});

test("counts characters by code point, so emoji count once", () => {
  assert.equal(charLength("😀😀"), 2);
  const atLimit = "😀".repeat(LIMITS.maxMessageChars);
  assert.equal(validateChatPayload({ message: atLimit }).ok, true);
  const overLimit = validateChatPayload({ message: "😀".repeat(LIMITS.maxMessageChars + 1) });
  assert.equal(overLimit.errorCode, "MESSAGE_TOO_LONG");
});

test("rejects a non-array conversationHistory", () => {
  for (const history of ["nope", {}, 3]) {
    const result = validateChatPayload({ message: "hi", conversationHistory: history });
    assert.equal(result.ok, false);
    assert.equal(result.errorCode, "INVALID_HISTORY");
  }
});

test("rejects more than maxHistoryEntries entries", () => {
  const history = Array.from({ length: LIMITS.maxHistoryEntries + 1 }, () => ({
    role: "user",
    content: "x",
  }));
  const result = validateChatPayload({ message: "hi", conversationHistory: history });
  assert.equal(result.ok, false);
  assert.equal(result.status, 413);
  assert.equal(result.errorCode, "HISTORY_TOO_LONG");
});

test("rejects malformed history entries", () => {
  const cases = [
    { role: "system", content: "x" },
    { role: "user", content: 5 },
    { role: "user", content: "   " },
    { role: "user", content: "x", extra: true },
    "not an object",
  ];
  for (const entry of cases) {
    const result = validateChatPayload({ message: "hi", conversationHistory: [entry] });
    assert.equal(result.ok, false);
    assert.equal(result.errorCode, "INVALID_HISTORY_ENTRY", JSON.stringify(entry));
  }
});

test("rejects a history entry over maxHistoryEntryChars", () => {
  const result = validateChatPayload({
    message: "hi",
    conversationHistory: [
      { role: "assistant", content: "b".repeat(LIMITS.maxHistoryEntryChars + 1) },
    ],
  });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "HISTORY_ENTRY_TOO_LONG");
  assert.equal(result.status, 413);
});

test("rejects a combined conversation over maxConversationChars", () => {
  const entry = "c".repeat(LIMITS.maxMessageChars);
  const history = Array.from({ length: 6 }, () => ({ role: "user", content: entry }));
  const result = validateChatPayload({ message: entry, conversationHistory: history });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "CONVERSATION_TOO_LONG");
  assert.equal(result.status, 413);
});

test("keeps history role and content, preserving assistant turns", () => {
  const result = validateChatPayload({
    message: "what next?",
    conversationHistory: [
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
    ],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.conversationHistory, [
    { role: "user", content: "hi" },
    { role: "assistant", content: "hello" },
  ]);
});

test("payloadByteLength measures UTF-8 bytes", () => {
  assert.equal(payloadByteLength({ a: "abc" }), Buffer.byteLength('{"a":"abc"}'));
  assert.ok(payloadByteLength({ a: "😀" }) > payloadByteLength({ a: "a" }));
});
