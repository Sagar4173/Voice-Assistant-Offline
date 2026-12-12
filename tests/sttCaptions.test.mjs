import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const {
  isNonSpeechTranscript,
  stripNonSpeechCaptions,
  transcriptReviewFrom,
  decideVoiceTranscriptAction,
} = load("utils/transcriptReview.js");
const { describeUnrecognizedSpeech } = load("utils/sttMessages.js");

test("Whisper captions are rejected in every case variant", () => {
  const captions = [
    "[speaking in foreign language]",
    "[Speaking in Foreign Language]",
    "[SPEAKING IN FOREIGN LANGUAGE]",
    "[Music]",
    "[music]",
    "[MUSIC]",
    "[BLANK_AUDIO]",
    "[blank_audio]",
    "[INAUDIBLE]",
    "[inaudible]",
    "[Applause]",
    "[ Silence ]",
    "(music)",
    "(laughing)",
    "♪",
    "♪ ♪ ♪",
    "[Music] [Music]",
  ];
  for (const caption of captions) {
    assert.equal(
      isNonSpeechTranscript(caption),
      true,
      `${JSON.stringify(caption)} is a caption, not speech`,
    );
    assert.equal(
      transcriptReviewFrom(caption),
      null,
      `${JSON.stringify(caption)} must not open transcript review`,
    );
  }
});

test("a caption never becomes a submit action", () => {
  assert.equal(decideVoiceTranscriptAction("[Music]"), "ignore");
  assert.equal(decideVoiceTranscriptAction("[MUSIC]", { autoSubmit: true }), "ignore");
  assert.equal(
    decideVoiceTranscriptAction("[speaking in foreign language]", { autoSubmit: true }),
    "ignore",
  );
});

test("real speech containing ordinary brackets is kept", () => {
  const spoken = [
    "Ask [name] about the meeting",
    "I said (quietly) that it works",
    "Use the [SEND] button",
    "What does [Music] mean in a transcript?",
    "Hello.",
    "Who are you?",
  ];
  for (const text of spoken) {
    assert.equal(isNonSpeechTranscript(text), false, `${text} is speech`);
    assert.notEqual(transcriptReviewFrom(text), null, `${text} stays reviewable`);
  }
});

test("legitimate bracketed, parenthesized and quoted speech survives stripping exactly", () => {
  const spoken = [
    "Ask [name] about the meeting",
    "Use the [SEND] button",
    "I said (quietly) that it works",
    "What is 2 (two) plus 2?",
    "Send the message [tomorrow]",
    'He said "stop" and left',
    "The 【draft】 is ready",
    "Rate it *five* stars",
  ];
  for (const text of spoken) {
    assert.equal(stripNonSpeechCaptions(text), text, `${text} must be unchanged`);
    assert.equal(transcriptReviewFrom(text)?.text, text, `${text} reaches review intact`);
  }
});

test("caption-only noise is rejected in every delimiter and case variant", () => {
  const captions = [
    "[music]",
    "[ Music ]",
    "[BGM]",
    "[applause]",
    "[cheering]",
    "(LAUGHING)",
    "( laughter )",
    "*laughs*",
    "【Music】",
    "（laughing）",
    "[BLANK_AUDIO]",
    "[blank audio]",
    "[no speech]",
    "[inaudible]",
    "[INDISTINCT]",
    "[crosstalk]",
    "[sighs]",
    "[clears throat]",
    "[speaking in foreign language]",
    "[speaking in a foreign language]",
    "[Speaks In Foreign Language]",
    "[speaking in a different language]",
    "[speaking in spanish language]",
    "♪ ♪",
    "(♪)",
    "[Music] ♪ [Applause]",
  ];
  for (const caption of captions) {
    assert.equal(isNonSpeechTranscript(caption), true, `${JSON.stringify(caption)} is a caption`);
    assert.equal(transcriptReviewFrom(caption), null, `${JSON.stringify(caption)} opens no review`);
    assert.equal(stripNonSpeechCaptions(caption), "", `${JSON.stringify(caption)} strips to nothing`);
    assert.equal(
      decideVoiceTranscriptAction(caption, { autoSubmit: true }),
      "ignore",
      `${JSON.stringify(caption)} can never be submitted`,
    );
  }
});

test("caption-looking spans inside a sentence are preserved exactly", () => {
  const spoken = [
    "What does [Music] mean in a transcript?",
    "[Music] hello there",
    "hello [INAUDIBLE] there",
    "(laughing) Good morning.",
    "Ask [name] about [Music] the meeting",
    "[BLANK_AUDIO] Use the [SEND] button (laughing)",
    "What is 2 (two) plus 2? [INAUDIBLE]",
    "  (laughing)  Good morning.  ",
  ];
  for (const text of spoken) {
    assert.equal(
      stripNonSpeechCaptions(text),
      text.trim(),
      `${text} is a sentence, not a caption: no word may be removed`,
    );
    assert.equal(
      transcriptReviewFrom(text)?.text,
      text.trim(),
      `${text} reaches review unchanged`,
    );
  }
});

test("a caption mixed into a sentence never becomes silence", () => {
  // The conservative rule: only a whole-utterance caption is dropped.
  assert.equal(isNonSpeechTranscript("What does [Music] mean in a transcript?"), false);
  assert.notEqual(transcriptReviewFrom("What does [Music] mean in a transcript?"), null);
  assert.equal(decideVoiceTranscriptAction("What does [Music] mean?"), "review");
});

test("whole-utterance captions are rejected while in-sentence lookalikes survive", () => {
  const captions = ["[Music]", "[speaking in foreign language]"];
  for (const caption of captions) {
    assert.equal(isNonSpeechTranscript(caption), true, `${caption} is a caption`);
    assert.equal(transcriptReviewFrom(caption), null, `${caption} opens no review`);
    assert.equal(stripNonSpeechCaptions(caption), "", `${caption} drops to nothing`);
  }

  const spoken = [
    "What does [Music] mean in a transcript?",
    "Ask [name] about the meeting",
    "I said (quietly) that it works",
  ];
  for (const text of spoken) {
    assert.equal(isNonSpeechTranscript(text), false, `${text} is speech`);
    assert.equal(stripNonSpeechCaptions(text), text, `${text} is preserved exactly`);
    assert.equal(transcriptReviewFrom(text)?.text, text, `${text} reaches review intact`);
  }
});

test("the caption message says speech was not recognised", () => {
  const message = describeUnrecognizedSpeech("ready");
  assert.match(message, /reliably recognised/i);
  assert.doesNotMatch(message, /\[Music\]/);
  assert.match(describeUnrecognizedSpeech("fallback"), /Web Speech/i);
});
