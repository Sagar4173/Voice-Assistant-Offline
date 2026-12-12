import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { load } from "./helpers.mjs";

const require = createRequire(import.meta.url);

/**
 * Integration harness for the recording hook.
 *
 * The hook imports React, so a minimal hooks runtime is installed in the module
 * cache before the compiled hook is loaded. Every DOM API the hook touches
 * (getUserMedia, AudioContext, MediaRecorder) is a faithful stub, and the VAD
 * frame scheduler plus the clock are driven by the test, so the real hook code
 * runs end to end without a browser.
 */

// ---------------------------------------------------------------- React stub

let activeRuntime = null;

function sameDeps(previous, next) {
  if (previous === null || next === null) return false;
  if (previous.length !== next.length) return false;
  return previous.every((value, index) => Object.is(value, next[index]));
}

function createRuntime() {
  return {
    slots: [],
    refs: [],
    callbacks: [],
    effects: [],
    queue: [],
    cursor: 0,
  };
}

const ReactStub = {
  useState(initial) {
    const runtime = activeRuntime;
    const index = runtime.cursor++;
    if (!(index in runtime.slots)) {
      runtime.slots[index] =
        typeof initial === "function" ? initial() : initial;
    }
    const set = (next) => {
      runtime.slots[index] =
        typeof next === "function" ? next(runtime.slots[index]) : next;
    };
    return [runtime.slots[index], set];
  },
  useRef(initial) {
    const runtime = activeRuntime;
    const index = runtime.cursor++;
    if (!runtime.refs[index]) runtime.refs[index] = { current: initial };
    return runtime.refs[index];
  },
  useCallback(callback, deps = null) {
    const runtime = activeRuntime;
    const index = runtime.cursor++;
    const previous = runtime.callbacks[index];
    if (!previous || !sameDeps(previous.deps, deps)) {
      runtime.callbacks[index] = { callback, deps };
    }
    return runtime.callbacks[index].callback;
  },
  useEffect(effect, deps = null) {
    const runtime = activeRuntime;
    const index = runtime.cursor++;
    runtime.queue.push({ index, effect, deps });
  },
};

const reactEntry = require.resolve("react");
require.cache[reactEntry] = {
  id: reactEntry,
  filename: reactEntry,
  loaded: true,
  exports: ReactStub,
};

const { useVoiceRecording } = load("hooks/useVoiceRecording.js");

function runQueuedEffects(runtime) {
  const tasks = runtime.queue.splice(0);
  for (const task of tasks) {
    const previous = runtime.effects[task.index];
    const depsChanged =
      !previous ||
      previous.deps === null ||
      task.deps === null ||
      previous.deps.length !== task.deps.length ||
      task.deps.some((dep, index) => !Object.is(dep, previous.deps[index]));
    if (!depsChanged) continue;
    // React runs a previous cleanup only when that effect re-runs; an effect
    // with stable deps keeps its cleanup until unmount.
    if (previous?.cleanup) previous.cleanup();
    runtime.effects[task.index] = { deps: task.deps, cleanup: task.effect() };
  }
}

function renderHook(options = {}) {
  const runtime = createRuntime();
  let api = null;

  const render = () => {
    activeRuntime = runtime;
    runtime.cursor = 0;
    // The harness drives the hook through a stub React runtime rather than a
    // component; the rules-of-hooks placement check assumes a real renderer.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    api = useVoiceRecording(options);
    runQueuedEffects(runtime);
    return api;
  };

  render();

  return {
    get api() {
      return api;
    },
    rerender: render,
    unmount() {
      for (const effect of runtime.effects) {
        if (effect?.cleanup) effect.cleanup();
      }
      runtime.effects.length = 0;
    },
  };
}

// ------------------------------------------------------------------ clock/rAF

const realDateNow = Date.now;
const realRequestAnimationFrame = globalThis.requestAnimationFrame;
const realCancelAnimationFrame = globalThis.cancelAnimationFrame;

let fakeNow = 1_700_000_000_000;
let nextFrameId = 1;
let frames = new Map();

function step(count = 1, msPerFrame = 16) {
  for (let i = 0; i < count; i += 1) {
    fakeNow += msPerFrame;
    const batch = [...frames.values()];
    frames.clear();
    for (const callback of batch) callback(fakeNow);
  }
}

function pendingFrames() {
  return frames.size;
}

// ---------------------------------------------------------------- media stubs

class FakeTrack {
  constructor() {
    this.kind = "audio";
    this.label = "Fake microphone";
    this.enabled = true;
    this.readyState = "live";
    this.muted = false;
    this.stopCount = 0;
  }
  getSettings() {
    return { sampleRate: 48000, channelCount: 1 };
  }
  stop() {
    this.stopCount += 1;
    this.readyState = "ended";
  }
}

class FakeStream {
  constructor() {
    this.active = true;
    this.id = "fake-stream";
    this.track = new FakeTrack();
  }
  getAudioTracks() {
    return [this.track];
  }
  getTracks() {
    return [this.track];
  }
}

class FakeAnalyser {
  constructor(context) {
    this.context = context;
    this.fftSize = 2048;
    this.smoothingTimeConstant = 0.8;
  }
  get frequencyBinCount() {
    return this.fftSize / 2;
  }
  getByteTimeDomainData(array) {
    if (this.context.throwOnRead) throw new Error("analyser closed");
    const byte = Math.round(128 + this.context.level * 127);
    array.fill(byte);
  }
}

class FakeAudioContext {
  constructor() {
    this.state = FakeAudioContext.initialState;
    this.level = 0;
    this.throwOnRead = false;
    this.resumeCount = 0;
    this.closeCount = 0;
    FakeAudioContext.instances.push(this);
  }
  async resume() {
    this.resumeCount += 1;
    this.state = "running";
  }
  async close() {
    this.closeCount += 1;
    this.state = "closed";
  }
  createMediaStreamSource() {
    return { connect() {} };
  }
  createAnalyser() {
    return new FakeAnalyser(this);
  }
  async decodeAudioData() {
    const samples =
      FakeAudioContext.decodedSamples ?? new Float32Array(16000).fill(0.25);
    return {
      sampleRate: 16000,
      duration: 1,
      length: samples.length,
      getChannelData: () => samples,
    };
  }
}
FakeAudioContext.initialState = "running";
FakeAudioContext.instances = [];
// When set, the decoded capture holds these samples instead of 0.25 tones.
FakeAudioContext.decodedSamples = null;

class FakeMediaRecorder {
  static supported = ["audio/webm;codecs=opus", "audio/webm"];
  static instances = [];
  static isTypeSupported(type) {
    return FakeMediaRecorder.supported.includes(type);
  }
  constructor(stream, options = {}) {
    this.stream = stream;
    this.mimeType = options.mimeType ?? "audio/webm";
    this.state = "inactive";
    this.stopCount = 0;
    this.pauseCount = 0;
    this.resumeCount = 0;
    FakeMediaRecorder.instances.push(this);
  }
  start() {
    this.state = "recording";
    this.onstart?.();
  }
  pause() {
    this.state = "paused";
    this.pauseCount += 1;
  }
  resume() {
    this.state = "recording";
    this.resumeCount += 1;
  }
  stop() {
    this.stopCount += 1;
    this.state = "inactive";
    this.ondataavailable?.({
      data: new Blob([new Uint8Array(2048)], { type: this.mimeType }),
      timeStamp: fakeNow,
    });
    queueMicrotask(() => this.onstop?.());
  }
}

// --------------------------------------------------------------- env install

const realNavigatorDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "navigator",
);
const realAudioContext = globalThis.AudioContext;
const realMediaRecorder = globalThis.MediaRecorder;

let activeStreams = [];

function installEnvironment() {
  activeStreams = [];
  frames = new Map();
  nextFrameId = 1;
  fakeNow = 1_700_000_000_000;
  FakeAudioContext.initialState = "running";
  FakeAudioContext.instances = [];
  FakeAudioContext.decodedSamples = null;
  FakeMediaRecorder.instances = [];

  Date.now = () => fakeNow;
  globalThis.requestAnimationFrame = (callback) => {
    const id = nextFrameId++;
    frames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => {
          const stream = new FakeStream();
          activeStreams.push(stream);
          return stream;
        },
      },
    },
  });
  globalThis.AudioContext = FakeAudioContext;
  globalThis.MediaRecorder = FakeMediaRecorder;
}

function restoreEnvironment() {
  Date.now = realDateNow;
  globalThis.requestAnimationFrame = realRequestAnimationFrame;
  globalThis.cancelAnimationFrame = realCancelAnimationFrame;
  if (realNavigatorDescriptor) {
    Object.defineProperty(globalThis, "navigator", realNavigatorDescriptor);
  }
  globalThis.AudioContext = realAudioContext;
  globalThis.MediaRecorder = realMediaRecorder;
}

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const SILENCE_FRAMES = Math.ceil(800 / 16) + 2; // 800 ms window plus margin

function setup(options = {}) {
  installEnvironment();
  const completed = [];
  const errors = [];
  const harness = renderHook({
    maxDuration: 300000,
    onRecordingComplete: (audio, sampleRate) =>
      completed.push({ audio, sampleRate }),
    onError: (error) => errors.push(error),
    ...options,
  });
  return { harness, completed, errors };
}

async function startRecording(harness) {
  await harness.api.startRecording();
  harness.rerender();
  return FakeMediaRecorder.instances.at(-1);
}

let activeHarness = null;

test.afterEach(async () => {
  if (activeHarness) {
    activeHarness.unmount();
    activeHarness = null;
  }
  await flush();
  restoreEnvironment();
});

test("startRecording arms the VAD loop before the state effect commits", async () => {
  const { harness } = setup();
  activeHarness = harness;

  await harness.api.startRecording();

  assert.equal(
    pendingFrames(),
    1,
    "the loop is scheduled by startRecording itself",
  );
  assert.equal(
    harness.api.recordingState.isRecording,
    false,
    "the render that armed it still predates the state commit",
  );

  harness.rerender();
  assert.equal(harness.api.recordingState.isRecording, true);
  assert.equal(pendingFrames(), 1, "the state effect does not double-arm");
});

test("leading silence never stops the recording", async () => {
  const { harness } = setup();
  activeHarness = harness;
  const recorder = await startRecording(harness);

  const context = FakeAudioContext.instances[0];
  context.level = 0;
  step(SILENCE_FRAMES * 3, 16); // ~2.4 s of nothing said

  assert.equal(recorder.stopCount, 0, "silence before speech must not stop");
  assert.equal(pendingFrames(), 1, "the loop keeps listening for speech");
  assert.equal(harness.api.recordingState.isRecording, true);
});

test("speech onset arms the timer and trailing silence stops once", async () => {
  const { harness, completed } = setup();
  activeHarness = harness;
  const recorder = await startRecording(harness);

  const context = FakeAudioContext.instances[0];
  context.level = 0;
  step(13, 16); // ~200 ms of leading quiet

  context.level = 0.5;
  step(10, 16); // speech
  assert.equal(recorder.stopCount, 0, "speech keeps the recording alive");

  context.level = 0;
  step(SILENCE_FRAMES - 3, 16);
  assert.equal(recorder.stopCount, 0, "the 800 ms window has not elapsed");
  step(6, 16);
  assert.equal(recorder.stopCount, 1, "trailing silence stops the recording");

  await flush();
  assert.equal(completed.length, 1, "the captured audio is delivered");
  assert.ok(completed[0].audio instanceof Float32Array);
  assert.equal(completed[0].sampleRate, 16000, "native decode rate is kept");
  assert.equal(pendingFrames(), 0, "the loop is stopped after the stop");
});

test("continuous speech never stops the recording", async () => {
  const { harness } = setup();
  activeHarness = harness;
  const recorder = await startRecording(harness);

  const context = FakeAudioContext.instances[0];
  context.level = 0.5;
  step(250, 16); // 4 s of speech

  assert.equal(recorder.stopCount, 0);
  assert.equal(harness.api.recordingState.isRecording, true);
});

test("a suspended context yields unknown readings, not silence", async () => {
  const { harness } = setup();
  activeHarness = harness;
  const recorder = await startRecording(harness);

  const context = FakeAudioContext.instances[0];
  context.state = "suspended"; // e.g. the OS suspended the output device
  step(SILENCE_FRAMES * 1.5, 16);
  assert.equal(recorder.stopCount, 0, "unknown time must not count as silence");

  context.state = "running";
  context.level = 0.5;
  step(2, 16); // speech
  context.level = 0;
  step(SILENCE_FRAMES + 2, 16);
  assert.equal(recorder.stopCount, 1, "real silence still stops the recording");
});

test("a suspended AudioContext is resumed before measuring", async () => {
  const { harness } = setup();
  activeHarness = harness;
  FakeAudioContext.initialState = "suspended";

  await startRecording(harness);
  FakeAudioContext.initialState = "running";

  const context = FakeAudioContext.instances[0];
  assert.equal(context.resumeCount, 1, "startRecording awaits resume()");
  assert.equal(context.state, "running");
  assert.equal(pendingFrames(), 1, "the loop measures once resumed");
});

test("an analyser that throws is treated as unknown", async () => {
  const { harness } = setup();
  activeHarness = harness;
  const recorder = await startRecording(harness);

  const context = FakeAudioContext.instances[0];
  context.throwOnRead = true;
  step(SILENCE_FRAMES * 2, 16);
  assert.equal(recorder.stopCount, 0, "a failed read is not silence");

  context.throwOnRead = false;
  context.level = 0.5;
  step(2, 16);
  context.level = 0;
  step(SILENCE_FRAMES + 2, 16);
  assert.equal(recorder.stopCount, 1);
});

test("pause stops the VAD loop and resume re-arms it", async () => {
  const { harness } = setup();
  activeHarness = harness;
  const recorder = await startRecording(harness);

  harness.api.pauseRecording();
  harness.rerender();
  assert.equal(recorder.pauseCount, 1);
  assert.equal(harness.api.recordingState.isPaused, true);
  assert.equal(pendingFrames(), 0, "no frames are scheduled while paused");

  const context = FakeAudioContext.instances[0];
  context.level = 0;
  step(SILENCE_FRAMES * 2, 16);
  assert.equal(recorder.stopCount, 0, "a paused recording is never auto-stopped");

  harness.api.resumeRecording();
  harness.rerender();
  assert.equal(recorder.resumeCount, 1);
  assert.equal(harness.api.recordingState.isPaused, false);
  assert.equal(pendingFrames(), 1, "the loop is re-armed after resume");

  context.level = 0.5;
  step(2, 16);
  context.level = 0;
  step(SILENCE_FRAMES + 2, 16);
  assert.equal(recorder.stopCount, 1, "trailing silence still applies after resume");
});

test("manual stop cleans up exactly once", async () => {
  const { harness } = setup();
  activeHarness = harness;
  const recorder = await startRecording(harness);

  harness.api.stopRecording();
  assert.equal(recorder.stopCount, 1);
  await flush();
  harness.rerender();

  const stream = activeStreams[0];
  const context = FakeAudioContext.instances[0];
  assert.equal(stream.track.stopCount, 1, "the microphone is released");
  assert.equal(context.closeCount, 1, "the recording context is closed");
  assert.equal(pendingFrames(), 0, "the VAD loop is stopped");
  assert.equal(harness.api.recordingState.isRecording, false);

  harness.api.stopRecording();
  assert.equal(recorder.stopCount, 1, "a second stop is a no-op");
});

test("a capture with no signal is reported as a silent capture", async () => {
  const silent = [];
  const { harness, completed } = setup({
    onSilentCapture: (reason) => silent.push(reason),
  });
  activeHarness = harness;
  await startRecording(harness);

  // Digital silence: nothing above the noise floor in the decoded buffer.
  FakeAudioContext.decodedSamples = new Float32Array(16000);
  harness.api.stopRecording();
  await flush();

  assert.deepEqual(silent, ["silent"], "the capture problem is reported");
  assert.equal(
    completed.length,
    0,
    "silence is not handed to Whisper as if it were speech",
  );
});

test("a muted microphone is named as the reason, not the audio", async () => {
  const silent = [];
  const { harness, completed } = setup({
    onSilentCapture: (reason) => silent.push(reason),
  });
  activeHarness = harness;
  const recorder = await startRecording(harness);

  FakeAudioContext.decodedSamples = new Float32Array(16000);
  recorder.stream.track.muted = true;
  harness.api.stopRecording();
  await flush();

  assert.deepEqual(silent, ["muted"]);
  assert.equal(completed.length, 0);
});

test("unmount releases the microphone, context and loop", async () => {
  const { harness } = setup();
  const recorder = await startRecording(harness);

  harness.unmount();
  activeHarness = null;
  await flush();

  const stream = activeStreams[0];
  const context = FakeAudioContext.instances[0];
  assert.equal(recorder.stopCount, 1);
  // Both the unmount cleanup and the onstop handler release the stream and
  // close the context; Track.stop and AudioContext.close are no-ops when
  // already ended/closed, so the requirement is at least one release.
  assert.ok(stream.track.stopCount >= 1, "the microphone is released");
  assert.ok(context.closeCount >= 1, "the recording context is closed");
  assert.equal(pendingFrames(), 0);
});

test.after(() => {
  delete require.cache[reactEntry];
});
