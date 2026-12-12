import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load } from "./helpers.mjs";

const { resampleAudio, toWhisperSampleRate, WHISPER_SAMPLE_RATE } = load(
  "utils/audioUtils.js"
);

const repoRoot = path.join(import.meta.dirname, "..");
const vendorBundle = fs.readFileSync(
  path.join(repoRoot, "public", "vendor", "transformers.min.js"),
  "utf8"
);
const sttWorkerSource = fs.readFileSync(
  path.join(repoRoot, "public", "workers", "stt-worker.js"),
  "utf8"
);

/** Mono 440 Hz sine, amplitude 1, at the given sample rate. */
function makeSine(sampleRate, seconds, freqHz = 440) {
  const length = Math.round(sampleRate * seconds);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

/** Fundamental frequency estimated from upward zero crossings. */
function estimateFreq(signal, sampleRate) {
  let crossings = 0;
  for (let i = 1; i < signal.length; i += 1) {
    if (signal[i - 1] < 0 && signal[i] >= 0) crossings += 1;
  }
  return crossings / (signal.length / sampleRate);
}

/**
 * The Whisper feature extractor in the shipped Transformers.js build slices a
 * 30 s window of `n_samples` at its configured sample rate and has no
 * resampling step, so the caller is the only place that can convert 44.1/48 kHz
 * capture to the 16 kHz the model expects.
 */
test("vendored WhisperFeatureExtractor assumes 16 kHz and never resamples", () => {
  const classMarker = "class j extends _{constructor(e){super(e),this.config.mel_filters??=";
  const start = vendorBundle.indexOf(classMarker);
  assert.ok(start > 0, "WhisperFeatureExtractor class not found in vendor bundle");

  const extractorBody = vendorBundle.slice(start, start + 2000);
  assert.match(extractorBody, /this\.config\.sampling_rate/, "must read sampling_rate from its config");
  assert.match(extractorBody, /this\.config\.n_fft/, "must use the 400-sample FFT");
  assert.match(extractorBody, /this\.config\.hop_length/, "must use the 160-sample hop");
  assert.match(extractorBody, /this\.config\.n_samples/, "must window on n_samples (30 s x 16 kHz)");
  assert.doesNotMatch(extractorBody, /read_audio/, "extractor must not decode audio");
  assert.doesNotMatch(extractorBody, /resampl/i, "extractor must not resample audio");
});

test("ASR pipeline decodes only strings/URLs, so Float32Array input keeps its rate", () => {
  const loaderHead =
    "async function d(e,t){return Array.isArray(e)||(e=[e]),await Promise.all(e.map((e=>";
  const floatBranch =
    '"string"==typeof e||e instanceof URL?(0,l.read_audio)(e,t):e instanceof Float64Array?new Float32Array(e):e';

  assert.ok(vendorBundle.includes(loaderHead), "audio loader not found in vendor bundle");
  assert.ok(
    vendorBundle.includes(floatBranch),
    "loader must resample only strings/URLs and pass Float32Array through untouched"
  );
});

test("no audio resampling exists anywhere in the vendored bundle", () => {
  const hits = [];
  const re = /resampl/gi;
  let match;
  while ((match = re.exec(vendorBundle)) !== null) {
    hits.push(vendorBundle.slice(Math.max(0, match.index - 150), match.index + 60));
  }
  assert.ok(hits.length > 0, "expected the image-resize kernels to use the word resample");
  for (const context of hits) {
    assert.doesNotMatch(context, /audio|whisper|mel|feature_extractor/i, context);
  }
});

test("resampleAudio converts 44.1 kHz capture to the 16 kHz the extractor expects", () => {
  const sourceRate = 44100;
  const seconds = 0.25;
  const source = makeSine(sourceRate, seconds);

  const out = resampleAudio(source, sourceRate, 16000);
  assert.notStrictEqual(out, source);
  const expectedLength = Math.round((source.length * 16000) / sourceRate);
  assert.equal(out.length, expectedLength, "length must follow the rate ratio");
  assert.ok(out instanceof Float32Array);

  const outSeconds = out.length / 16000;
  assert.ok(
    Math.abs(outSeconds - seconds) < 1 / 16000,
    `duration ${outSeconds}s drifted from ${seconds}s`
  );

  const freq = estimateFreq(out, 16000);
  assert.ok(
    Math.abs(freq - 440) / 440 < 0.03,
    `pitch moved to ${freq.toFixed(1)} Hz, expected ~440 Hz`
  );

  let finite = true;
  let peak = 0;
  for (const v of out) {
    if (!Number.isFinite(v)) finite = false;
    peak = Math.max(peak, Math.abs(v));
  }
  assert.ok(finite, "resampled audio must contain only finite samples");
  assert.ok(peak > 0.9 && peak <= 1.0001, `peak amplitude ${peak} out of range`);
});

test("resampleAudio converts 48 kHz capture to 16 kHz without changing pitch", () => {
  const sourceRate = 48000;
  const seconds = 0.25;
  const source = makeSine(sourceRate, seconds);

  const out = resampleAudio(source, sourceRate, 16000);
  assert.equal(out.length, Math.round((source.length * 16000) / sourceRate));
  assert.ok(Math.abs(out.length / 16000 - seconds) < 1 / 16000);

  const freq = estimateFreq(out, 16000);
  assert.ok(Math.abs(freq - 440) / 440 < 0.03, `pitch moved to ${freq.toFixed(1)} Hz`);
});

test("resampleAudio returns input untouched when rates already match", () => {
  const source = makeSine(16000, 0.1);
  assert.strictEqual(resampleAudio(source, 16000, 16000), source);
});

test("STT worker logs no raw audio samples and no transcript text", () => {
  assert.doesNotMatch(sttWorkerSource, /firstFew/, "raw sample dump must be removed");
  assert.doesNotMatch(sttWorkerSource, /maxVal|minVal/, "sample min/max dump must be removed");
  assert.doesNotMatch(
    sttWorkerSource,
    /console\.(log|info|debug)\([^)]*result\.text/,
    "transcript must not be logged"
  );
  assert.doesNotMatch(sttWorkerSource, /JSON\.stringify\(result/, "result payload must not be logged");
  assert.match(sttWorkerSource, /"STT Worker: transcription finished"/, "useful diagnostics must remain");
});

/**
 * Runs the real stt-worker.js in a VM with the Transformers.js vendor module
 * replaced by a stub that records what the ASR pipeline is handed.
 */
/**
 * Runs the real stt-worker.js with only its dynamic vendor import replaced by a
 * stub, so the test can observe exactly what reaches the ASR pipeline.
 */
function startSttWorker() {
  const posted = [];
  const handlers = {};
  const calls = [];

  const stubTransformers = {
    env: {},
    pipeline: async () => async (audio, opts) => {
      calls.push({ audio, opts });
      return { text: "hello world" };
    },
  };

  const patchedSource = sttWorkerSource.replace(
    'await import("/vendor/transformers.min.js")',
    "__stubTransformers"
  );
  assert.notEqual(
    patchedSource,
    sttWorkerSource,
    "vendor import specifier not found in stt-worker.js"
  );

  const fakeSelf = {
    postMessage: (message) => posted.push(message),
    addEventListener: (type, handler) => {
      handlers[type] = handler;
    },
    Transformers: undefined,
  };
  const quietConsole = { log() {}, warn() {}, error() {}, info() {}, debug() {} };

  new Function("self", "console", "__stubTransformers", patchedSource)(
    fakeSelf,
    quietConsole,
    stubTransformers
  );

  const dispatch = (data) => handlers.message({ data });

  const waitForMessage = async (predicate) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const found = posted.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`message not posted: ${posted.map((m) => m.type).join(",")}`);
  };

  return { dispatch, posted, waitForMessage, calls };
}

test("integration: 48 kHz capture reaches the Whisper pipeline as 16 kHz audio", async () => {
  const worker = startSttWorker();
  await worker.dispatch({ type: "INITIALIZE", id: "init-1" });
  await worker.waitForMessage((m) => m.type === "MODEL_LOADED");
  worker.posted.length = 0;

  const sourceRate = 48000;
  const seconds = 0.5;
  const capture = makeSine(sourceRate, seconds);
  const captureBefore = Float32Array.from(capture);

  const prepared = toWhisperSampleRate(capture, sourceRate);
  assert.equal(prepared.sampleRate, WHISPER_SAMPLE_RATE);

  await worker.dispatch({
    type: "PROCESS_AUDIO",
    id: "audio-1",
    payload: { audioData: prepared.audioData, type: "final", config: { sampleRate: prepared.sampleRate } },
  });

  const result = await worker.waitForMessage((m) => m.id === "audio-1");
  assert.equal(result.type, "RESULT");
  assert.equal(result.payload.text, "hello world");

  assert.equal(worker.calls.length, 1, "exactly one pipeline call per utterance");
  const [{ audio, opts }] = worker.calls;

  const expectedSamples = Math.round((capture.length * WHISPER_SAMPLE_RATE) / sourceRate);
  assert.equal(audio.length, expectedSamples, "pipeline must receive 16 kHz audio");
  assert.strictEqual(audio, prepared.audioData, "worker must not re-wrap or alter the 16 kHz audio");
  assert.ok(Math.abs(audio.length / WHISPER_SAMPLE_RATE - seconds) < 1 / WHISPER_SAMPLE_RATE);

  assert.equal("sampling_rate" in opts, false, "the inert sampling_rate option must be gone");
  // whisper-tiny.en is an English-only checkpoint: transformers.js must not be
  // given a language token its decoder prompt has no room for.
  assert.equal("language" in opts, false, "English-only models must not receive a language option");
  assert.equal(opts.return_timestamps, false);

  assert.equal(capture.length, captureBefore.length, "original capture must be preserved");
  assert.deepEqual(capture, captureBefore, "original capture must be unmodified for other features");
  assert.ok(Math.abs(estimateFreq(audio, WHISPER_SAMPLE_RATE) - 440) / 440 < 0.03);
});

test("toWhisperSampleRate leaves 16 kHz input untouched and clamps the rate", () => {
  const already16k = makeSine(16000, 0.1);
  const same = toWhisperSampleRate(already16k, 16000);
  assert.strictEqual(same.audioData, already16k, "no copy when already 16 kHz");
  assert.equal(same.sampleRate, WHISPER_SAMPLE_RATE);

  const empty = toWhisperSampleRate(new Float32Array(0), 0);
  assert.equal(empty.audioData.length, 0);
  assert.equal(empty.sampleRate, WHISPER_SAMPLE_RATE);
});
