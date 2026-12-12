/**
 * Request validation for the chat endpoints. Pure functions only: no network,
 * no Next.js types, so the rules can be unit tested directly.
 */

import type { ApiErrorCode } from "./errors";

export const LIMITS = {
  /**
   * Largest accepted JSON body, in UTF-8 bytes. Sits above the character
   * limits on purpose: one character can cost up to 4 bytes, so a full
   * 24 000-character conversation in a non-Latin script must still fit.
   */
  maxBodyBytes: 128 * 1024,
  /** Longest single user message, in characters. */
  maxMessageChars: 4000,
  /** Most history entries accepted. */
  maxHistoryEntries: 20,
  /** Longest single history entry, in characters. */
  maxHistoryEntryChars: 4000,
  /** Total characters across the message and all history entries. */
  maxConversationChars: 24000,
} as const;

export type ChatRole = "user" | "assistant";

export interface ChatHistoryEntry {
  role: ChatRole;
  content: string;
}

export interface ChatPayload {
  message: string;
  conversationHistory: ChatHistoryEntry[];
}

export interface ValidationFailure {
  ok: false;
  status: number;
  error: string;
  errorCode: ApiErrorCode;
  message: string;
}

export type ValidationResult =
  | { ok: true; value: ChatPayload }
  | ValidationFailure;

const ALLOWED_FIELDS = ["message", "conversationHistory"];

/** Character count by code point, so emoji and CJK count as one character. */
export function charLength(value: string): number {
  return Array.from(value).length;
}

export function payloadByteLength(raw: unknown): number {
  const serialised = JSON.stringify(raw);
  if (typeof serialised !== "string") return 0;
  return new TextEncoder().encode(serialised).length;
}

function fail(
  status: number,
  errorCode: ApiErrorCode,
  error: string,
  message: string,
): ValidationFailure {
  return { ok: false, status, error, errorCode, message };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

export function validateChatPayload(raw: unknown): ValidationResult {
  if (!isPlainObject(raw)) {
    return fail(
      400,
      "INVALID_BODY",
      "Invalid request",
      "Request body must be a JSON object.",
    );
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_FIELDS.includes(key)) {
      return fail(
        400,
        "INVALID_BODY",
        "Invalid request",
        `Unexpected field "${key}".`,
      );
    }
  }

  const { message, conversationHistory } = raw;

  if (typeof message !== "string") {
    return fail(
      400,
      "INVALID_MESSAGE",
      "Invalid request",
      "Message required",
    );
  }

  const trimmedMessage = message.trim();
  if (!trimmedMessage) {
    return fail(
      400,
      "INVALID_MESSAGE",
      "Invalid request",
      "Message required",
    );
  }

  if (charLength(trimmedMessage) > LIMITS.maxMessageChars) {
    return fail(
      413,
      "MESSAGE_TOO_LONG",
      "Message too long",
      `Message must be ${LIMITS.maxMessageChars} characters or fewer.`,
    );
  }

  if (
    conversationHistory !== undefined &&
    !Array.isArray(conversationHistory)
  ) {
    return fail(
      400,
      "INVALID_HISTORY",
      "Invalid request",
      "conversationHistory must be an array",
    );
  }

  const history: ChatHistoryEntry[] = [];

  if (Array.isArray(conversationHistory)) {
    if (conversationHistory.length > LIMITS.maxHistoryEntries) {
      return fail(
        413,
        "HISTORY_TOO_LONG",
        "Conversation too long",
        `conversationHistory must contain at most ${LIMITS.maxHistoryEntries} entries.`,
      );
    }

    for (const entry of conversationHistory) {
      if (
        !isPlainObject(entry) ||
        typeof entry.content !== "string" ||
        (entry.role !== "user" && entry.role !== "assistant")
      ) {
        return fail(
          400,
          "INVALID_HISTORY_ENTRY",
          "Invalid request",
          "Invalid conversationHistory entry",
        );
      }

      for (const key of Object.keys(entry)) {
        if (key !== "role" && key !== "content") {
          return fail(
            400,
            "INVALID_HISTORY_ENTRY",
            "Invalid request",
            `Unexpected field "${key}" in conversationHistory entry.`,
          );
        }
      }

      const content = entry.content;
      if (!content.trim()) {
        return fail(
          400,
          "INVALID_HISTORY_ENTRY",
          "Invalid request",
          "Invalid conversationHistory entry",
        );
      }

      if (charLength(content) > LIMITS.maxHistoryEntryChars) {
        return fail(
          413,
          "HISTORY_ENTRY_TOO_LONG",
          "Conversation too long",
          `Each conversationHistory entry must be ${LIMITS.maxHistoryEntryChars} characters or fewer.`,
        );
      }

      history.push({ role: entry.role, content });
    }
  }

  const totalChars =
    charLength(trimmedMessage) +
    history.reduce((sum, entry) => sum + charLength(entry.content), 0);

  if (totalChars > LIMITS.maxConversationChars) {
    return fail(
      413,
      "CONVERSATION_TOO_LONG",
      "Conversation too long",
      `The message and conversationHistory together must be ${LIMITS.maxConversationChars} characters or fewer.`,
    );
  }

  return {
    ok: true,
    value: { message: trimmedMessage, conversationHistory: history },
  };
}
