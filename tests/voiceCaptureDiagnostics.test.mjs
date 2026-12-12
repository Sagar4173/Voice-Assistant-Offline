import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

/**
 * The recorder's two user-visible failure modes: a capture that holds no signal
 * (reported as a microphone problem) and a capture that finishes while the
 * model is still loading (waited for, not discarded).
 */

const {
  prepareCaptureForWhisper,
  MAX_CAPTURE_GAIN,
  SPEECH_PEAK_FLOOR,
} = load("utils/audioUtils.js");
const { describeSilentCapture, describeEmptyTranscript } = load(
  "utils/sttMessages.js",
);
const { waitForSttReady } = load("utils/sttReadiness.js");

function capture(peak, length = 1600) {
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    samples[i] = i % 2 === 0 ? peak : -peak;
  }
  return samples;
}

function peakOf(samples) {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak;
}

// ------------------------------------------------------------ capture gain

test("digital silence is never amplified", () => {
  const quiet = capture(0.002);
  const prepared = prepareCaptureForWhisper(quiet);

  assert.equal(prepared.gain, 1, "noise must not be boosted into fake signal");
  assert.equal(prepared.audio, quiet, "the buffer is returned untouched");
  assert.ok(
    Math.abs(peakOf(prepared.audio) - 0.002) < 1e-6,
    "the peak is unchanged (Float32 rounding aside)",
  );
});

test("an all-zero capture stays all zeros", () => {
  const zeros = new Float32Array(1600);
  const prepared = prepareCaptureForWhisper(zeros);

  assert.equal(prepared.gain, 1);
  assert.equal(prepared.peak, 0);
  assert.equal(peakOf(prepared.audio), 0);
});

test("a loud capture is left alone", () => {
  const loud = capture(0.9);
  const prepared = prepareCaptureForWhisper(loud);

  assert.equal(prepared.gain, 1);
  assert.equal(prepared.audio, loud);
});

test("a quiet but audible capture is boosted with a cap", () => {
  const quiet = capture(0.05);
  const prepared = prepareCaptureForWhisper(quiet);

  assert.equal(prepared.gain, MAX_CAPTURE_GAIN, "0.5/0.05 would be 10x");
  assert.ok(prepared.gain <= MAX_CAPTURE_GAIN);
  assert.ok(Math.abs(peakOf(prepared.audio) - 0.4) < 1e-6);
  assert.ok(prepared.audio !== quiet, "a boosted buffer is a copy");
  assert.ok(
    Math.abs(peakOf(quiet) - 0.05) < 1e-6,
    "the caller's audio is not mutated",
  );
});

test("the boost never drives the capture past full scale", () => {
  for (const peak of [0.02, 0.03, 0.1, 0.39]) {
    const prepared = prepareCaptureForWhisper(capture(peak));
    assert.ok(
      peakOf(prepared.audio) <= 0.5 + 1e-6,
      `peak ${peak} must stay below clipping, got ${peakOf(prepared.audio)}`,
    );
  }
});

test("the floor and the cap are the documented constants", () => {
  assert.equal(SPEECH_PEAK_FLOOR, 0.02);
  assert.equal(MAX_CAPTURE_GAIN, 8);
});

// ---------------------------------------------------------------- messages

test("the muted message names the mute", () => {
  const message = describeSilentCapture("muted");
  assert.match(message, /muted/i);
  assert.doesNotMatch(message, /recognis/i);
});

test("the silent message points at the microphone", () => {
  const message = describeSilentCapture("silent");
  assert.match(message, /microphone/i);
  assert.doesNotMatch(message, /recognis/i);
});

test("a capture problem is not reported as an empty transcript", () => {
  const emptyTranscript = describeEmptyTranscript("ready");

  assert.notEqual(describeSilentCapture("silent"), emptyTranscript);
  assert.notEqual(describeSilentCapture("muted"), emptyTranscript);
});

test("an unknown reason falls back to the silent message", () => {
  assert.equal(
    describeSilentCapture("something-else"),
    describeSilentCapture("silent"),
  );
});

// -------------------------------------------------------------- readiness

function fixedClock() {
  return { time: 0, sleeps: 0 };
}

test("an already ready engine resolves without waiting", async () => {
  const clock = fixedClock();
  const ready = await waitForSttReady(() => "ready", {
    now: () => clock.time,
    sleep: async (ms) => {
      clock.time += ms;
      clock.sleeps += 1;
    },
  });

  assert.equal(ready, true);
  assert.equal(clock.sleeps, 0);
});

test("a loading engine is waited for until it is ready", async () => {
  const clock = fixedClock();
  const statuses = ["idle", "initializing", "loading", "loading", "ready"];

  const ready = await waitForSttReady(
    () => statuses[Math.min(clock.sleeps, statuses.length - 1)],
    {
      timeoutMs: 10000,
      pollMs: 100,
      now: () => clock.time,
      sleep: async (ms) => {
        clock.time += ms;
        clock.sleeps += 1;
      },
    },
  );

  assert.equal(ready, true, "the audio is kept until the model is ready");
  assert.ok(clock.sleeps >= 4);
});

test("an engine that failed stops the wait immediately", async () => {
  const clock = fixedClock();
  const ready = await waitForSttReady(() => "error", {
    now: () => clock.time,
    sleep: async (ms) => {
      clock.time += ms;
      clock.sleeps += 1;
    },
  });

  assert.equal(ready, false);
  assert.equal(clock.sleeps, 0, "a terminal failure is not retried");
});

test("the wait is bounded by its timeout", async () => {
  const clock = fixedClock();
  const ready = await waitForSttReady(() => "loading", {
    timeoutMs: 1000,
    pollMs: 100,
    now: () => clock.time,
    sleep: async (ms) => {
      clock.time += ms;
      clock.sleeps += 1;
    },
  });

  assert.equal(ready, false);
  assert.equal(clock.time, 1000, "the loop stops at the deadline");
  assert.equal(clock.sleeps, 10);
});
