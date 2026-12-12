import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const {
  MIN_RECORDING_DURATION_MS,
  decideRecordingStop,
  formatRecordingSeconds,
} = load("utils/recordingSession.js");
const { describeEmptyTranscript, describeShortRecording, describeSilentCapture } =
  load("utils/sttMessages.js");

test("a short recording is discarded but the stop is still a real stop", () => {
  for (const elapsed of [0, 1, 250, 900, MIN_RECORDING_DURATION_MS - 1]) {
    const decision = decideRecordingStop(elapsed);
    assert.equal(
      decision.discard,
      true,
      `${elapsed}ms must be discarded, not sent to the recogniser`,
    );
    assert.equal(decision.elapsedMs, elapsed);
  }
});

test("a normal recording is transcribed", () => {
  for (const elapsed of [
    MIN_RECORDING_DURATION_MS,
    MIN_RECORDING_DURATION_MS + 1,
    3_000,
    45_000,
  ]) {
    const decision = decideRecordingStop(elapsed);
    assert.equal(decision.discard, false, `${elapsed}ms must reach the recogniser`);
    assert.equal(decision.elapsedMs, elapsed);
  }
});

test("the stop decision is total: a broken clock cannot skip cleanup", () => {
  for (const elapsed of [Number.NaN, -2_000, Number.POSITIVE_INFINITY]) {
    const decision = decideRecordingStop(elapsed);
    assert.equal(decision.discard, true);
    assert.ok(Number.isFinite(decision.elapsedMs));
    assert.equal(decision.elapsedMs, 0);
  }
});

test("every stop decision can report its duration", () => {
  assert.equal(formatRecordingSeconds(900), "0.9");
  assert.equal(formatRecordingSeconds(1_500), "1.5");
  assert.equal(formatRecordingSeconds(0), "0.1");
  assert.equal(formatRecordingSeconds(Number.NaN), "0.1");
});

test("the short-recording message is distinct from silence and empty speech", () => {
  const short = describeShortRecording(900);
  const silent = describeSilentCapture("silent");
  const empty = describeEmptyTranscript("ready");

  assert.match(short, /too short/i);
  assert.match(short, /0\.9s/);
  assert.match(short, /type your message/i);
  assert.notEqual(short, silent);
  assert.notEqual(short, empty);
  assert.doesNotMatch(short, /no speech detected/i);
});
