import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const {
  canSubmitTranscript,
  decideVoiceTranscriptAction,
  transcriptReviewFrom,
} = load("utils/transcriptReview.js");

test("empty or whitespace-only speech produces nothing to review", () => {
  for (const transcript of ["", "   ", "\n\t ", null, undefined]) {
    assert.equal(
      decideVoiceTranscriptAction(transcript),
      "ignore",
      `${JSON.stringify(transcript)} must not open a review`,
    );
    assert.equal(transcriptReviewFrom(transcript), null);
  }
});

test("a voice transcript is reviewed by default and never auto-submitted", () => {
  const action = decideVoiceTranscriptAction("what is the weather");
  assert.equal(action, "review");
  assert.deepEqual(transcriptReviewFrom("  what is the weather  "), {
    text: "what is the weather",
  });
});

test("hands-free auto-submission exists as an opt-in seam only", () => {
  assert.equal(
    decideVoiceTranscriptAction("what is the weather", { autoSubmit: true }),
    "submit",
  );
  assert.equal(
    decideVoiceTranscriptAction("what is the weather", { autoSubmit: false }),
    "review",
  );
  assert.equal(
    decideVoiceTranscriptAction("   ", { autoSubmit: true }),
    "ignore",
    "auto-submit must still refuse empty speech",
  );
});

test("Send is gated on a reviewed, non-empty draft and no request in flight", () => {
  const base = { reviewing: true, busy: false };
  assert.equal(canSubmitTranscript("hello", base), true);
  assert.equal(canSubmitTranscript("  hello  ", base), true);
  assert.equal(canSubmitTranscript("", base), false);
  assert.equal(canSubmitTranscript("   ", base), false);
  assert.equal(canSubmitTranscript(null, base), false);
  assert.equal(canSubmitTranscript("hello", { reviewing: false, busy: false }), false);
  assert.equal(canSubmitTranscript("hello", { reviewing: true, busy: true }), false);
});
