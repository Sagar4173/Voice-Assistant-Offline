import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load } from "./helpers.mjs";

const { createVadMonitor, VAD_SILENCE_TIMEOUT_MS } = load("utils/vadMonitor.js");

const FRAME_MS = 16;
/** Frames covering the whole timeout window, derived from the module constant. */
const QUIET_FRAMES = Math.ceil(VAD_SILENCE_TIMEOUT_MS / FRAME_MS);

/**
 * Deterministic clock and frame scheduler: frames run only when the test steps
 * them, so timing expectations never depend on wall-clock speed.
 */
function makeHarness({ level, threshold = 0.01, silenceTimeoutMs } = {}) {
  let now = 0;
  let nextHandle = 1;
  const pending = new Map();
  const levels = [];
  const silences = [];
  let levelFn =
    typeof level === "function"
      ? level
      : () => (typeof level === "number" ? level : null);

  const monitor = createVadMonitor({
    readLevel: () => levelFn(),
    onLevel: (rms) => levels.push(rms),
    onSilence: () => silences.push(now),
    threshold: () => threshold,
    silenceTimeoutMs,
    now: () => now,
    schedule: (callback) => {
      const handle = nextHandle++;
      pending.set(handle, callback);
      return handle;
    },
    cancel: (handle) => {
      pending.delete(handle);
    },
  });

  return {
    monitor,
    levels,
    silences,
    setLevel: (fn) => {
      levelFn = fn;
    },
    pendingFrames: () => pending.size,
    step(frames = 1) {
      for (let i = 0; i < frames; i += 1) {
        now += FRAME_MS;
        const due = [...pending.values()];
        pending.clear();
        for (const callback of due) callback();
      }
      return now;
    },
    get now() {
      return now;
    },
  };
}

test("the VAD loop starts when recording begins and keeps running", () => {
  const harness = makeHarness({ level: 0.2 });

  assert.equal(harness.pendingFrames(), 0, "no frame is scheduled before start()");
  harness.monitor.start();
  assert.equal(harness.monitor.isRunning(), true);
  assert.equal(harness.pendingFrames(), 1, "start() arms the first frame");

  harness.step(3);
  assert.equal(harness.levels.length, 3, "each frame measures the level once");
  assert.equal(harness.pendingFrames(), 1, "the loop re-arms itself every frame");
  assert.equal(harness.monitor.isRunning(), true, "speech-level audio keeps recording alive");
  assert.deepEqual(harness.silences, []);
});

test("start() is idempotent and stop() cancels the pending frame", () => {
  const harness = makeHarness({ level: 0.2 });

  harness.monitor.start();
  harness.monitor.start();
  assert.equal(harness.pendingFrames(), 1, "a second start() must not double the loop");

  harness.monitor.stop();
  assert.equal(harness.monitor.isRunning(), false);
  assert.equal(harness.pendingFrames(), 0, "stop() cancels the scheduled frame");

  harness.step(2);
  assert.equal(harness.levels.length, 0, "a stopped loop measures nothing");
});

test("quiet audio triggers the automatic stop only after the configured timeout", () => {
  const harness = makeHarness({ level: 0 });

  harness.monitor.start();
  harness.step(1);
  const quietStartedAt = harness.now;

  harness.step(QUIET_FRAMES - 1);
  assert.deepEqual(
    harness.silences,
    [],
    `must not stop inside the ${VAD_SILENCE_TIMEOUT_MS} ms silence window`,
  );

  harness.step(3);
  assert.equal(harness.silences.length, 1, "quiet audio stops the recording");

  const elapsed = harness.silences[0] - quietStartedAt;
  assert.ok(elapsed > VAD_SILENCE_TIMEOUT_MS, "stop fires only after the timeout elapsed");
  assert.ok(
    elapsed <= VAD_SILENCE_TIMEOUT_MS + 2 * FRAME_MS,
    "stop fires on the frame after the timeout, not later",
  );
  assert.equal(harness.monitor.isRunning(), false, "the loop ends after auto-stop");
  assert.equal(harness.pendingFrames(), 0, "no frame is left scheduled after auto-stop");
});

test("speech-level audio prevents a premature stop", () => {
  const harness = makeHarness({ level: 0 });

  harness.monitor.start();
  harness.step(2);
  harness.setLevel(() => 0.3); // speech
  harness.step(QUIET_FRAMES + 10);
  assert.deepEqual(harness.silences, [], "a loud frame resets the silence window");
  assert.equal(harness.monitor.isRunning(), true);

  harness.setLevel(() => 0);
  harness.step(QUIET_FRAMES - 1);
  assert.deepEqual(harness.silences, [], "silence must start after the last loud frame");
  harness.step(3);
  assert.equal(harness.silences.length, 1, "a real silence still stops the recording");
});

test("a suspended AudioContext (unknown level) is never treated as silence", () => {
  const harness = makeHarness({ level: null });

  harness.monitor.start();
  harness.step(QUIET_FRAMES * 4);
  assert.deepEqual(
    harness.silences,
    [],
    "unknown audio must not stop the recording, however long it lasts",
  );
  assert.equal(harness.monitor.isRunning(), true);
  assert.ok(
    harness.levels.length > 0 && harness.levels.every((rms) => rms === null),
    "unknown frames are reported as null, not as a zero level",
  );

  // The context resumes and the user is quiet: the silence window starts fresh.
  harness.setLevel(() => 0);
  harness.step(QUIET_FRAMES - 1);
  assert.deepEqual(
    harness.silences,
    [],
    "the suspended stretch must not count towards the silence timeout",
  );
  harness.step(3);
  assert.equal(harness.silences.length, 1);
});

test("a measurement that throws counts as unknown, not as silence", () => {
  let shouldThrow = true;
  const harness = makeHarness({
    level: () => {
      if (shouldThrow) throw new Error("getByteTimeDomainData on a closed context");
    },
  });

  harness.monitor.start();
  harness.step(QUIET_FRAMES * 4);
  assert.deepEqual(harness.silences, [], "a throwing reader must not stop the recording");
  assert.equal(harness.monitor.isRunning(), true);

  shouldThrow = false;
  harness.setLevel(() => 0);
  harness.step(QUIET_FRAMES + 3);
  assert.equal(harness.silences.length, 1, "real silence still stops the recording");
});

/**
 * The hook needs React and a DOM to run, so its wiring is pinned against the
 * source: these are the lines the race condition lived in.
 */
test("recording hook arms the loop after marking recording active", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "hooks", "useVoiceRecording.ts"),
    "utf8",
  );

  const armed =
    /isRecordingRef\.current = true;\r?\n\s+vadMonitorRef\.current\?\.start\(\);/.test(
      source,
    );
  assert.ok(
    armed,
    "startRecording must set isRecordingRef before starting the VAD loop",
  );

  assert.match(
    source,
    /if \(recordingState\.isRecording && !recordingState\.isPaused\) \{\s*vadMonitorRef\.current\?\.start\(\);/,
    "the state effect must start the loop whenever recording becomes active",
  );
  assert.match(
    source,
    /await audioContext\.resume\(\)/,
    "the AudioContext must be resumed before it is used for measurements",
  );
  assert.match(
    source,
    /if \(context\.state !== "running"\) return null;/,
    "a non-running context must yield an unknown measurement, not silence",
  );
  assert.doesNotMatch(
    source,
    /cancelAnimationFrame\(animationFrameRef/,
    "the VAD loop is owned by the monitor, not a raw rAF ref",
  );
});
