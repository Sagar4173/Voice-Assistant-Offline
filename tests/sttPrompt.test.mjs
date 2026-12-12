import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.join(import.meta.dirname, "..");
const sttWorkerSource = fs.readFileSync(
  path.join(repoRoot, "public", "workers", "stt-worker.js"),
  "utf8",
);

const DEFAULT_MODEL = "Xenova/whisper-tiny.en";

/**
 * Runs the real stt-worker.js with only its dynamic vendor import replaced by a
 * stub, so the test observes exactly what the ASR pipeline is handed.
 */
function startSttWorker({ model, respond, failLoad } = {}) {
  let source = sttWorkerSource.replace(
    'await import("/vendor/transformers.min.js")',
    "__stubTransformers",
  );
  assert.notEqual(
    source,
    sttWorkerSource,
    "vendor import specifier not found in stt-worker.js",
  );

  if (model) {
    const marker = `const STT_MODEL = "${DEFAULT_MODEL}";`;
    assert.ok(source.includes(marker), "STT_MODEL constant not found in stt-worker.js");
    source = source.replace(marker, `const STT_MODEL = ${JSON.stringify(model)};`);
  }

  const posted = [];
  const handlers = {};
  const calls = [];
  const stubTransformers = {
    env: {},
    pipeline: async () => {
      if (failLoad) throw new Error("vendor model load failed");
      return async (audio, opts) => {
        calls.push({ audio, opts });
        if (respond) return respond(audio, opts);
        return { text: "hello world" };
      };
    },
  };
  const fakeSelf = {
    postMessage: (message) => posted.push(message),
    addEventListener: (type, handler) => {
      handlers[type] = handler;
    },
    Transformers: undefined,
  };
  const quietConsole = { log() {}, warn() {}, error() {}, info() {}, debug() {} };

  const internals = new Function(
    "self",
    "console",
    "__stubTransformers",
    `${source}\nreturn { buildPipelineOptions, isEnglishOnlyModel, STT_MODEL };`,
  )(fakeSelf, quietConsole, stubTransformers);

  const waitForMessage = async (predicate) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const found = posted.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`message not posted: ${posted.map((m) => m.type).join(",")}`);
  };

  return {
    internals,
    posted,
    calls,
    dispatch: (data) => handlers.message({ data }),
    waitForMessage,
    async initialize() {
      await handlers.message({ data: { type: "INITIALIZE", id: "init" } });
      return waitForMessage((m) => m.type === "MODEL_LOADED");
    },
  };
}

const AUDIO = new Float32Array(1600);

test("English-only checkpoints get no language or task option", () => {
  const worker = startSttWorker();
  const { buildPipelineOptions, isEnglishOnlyModel } = worker.internals;

  assert.equal(isEnglishOnlyModel("Xenova/whisper-tiny.en"), true);
  assert.equal(isEnglishOnlyModel("Xenova/whisper-base.en"), true);
  assert.equal(isEnglishOnlyModel("Xenova/whisper-tiny"), false);

  assert.deepEqual(
    buildPipelineOptions("Xenova/whisper-tiny.en", { language: "en" }),
    { return_timestamps: false },
    "no language token must reach an English-only decoder prompt",
  );
});

test("multilingual checkpoints keep the requested language and task", () => {
  const worker = startSttWorker();
  const { buildPipelineOptions } = worker.internals;

  assert.deepEqual(buildPipelineOptions("Xenova/whisper-tiny", { language: "fr" }), {
    return_timestamps: false,
    language: "fr",
  });
  assert.deepEqual(
    buildPipelineOptions("Xenova/whisper-small", { language: "de", task: "translate" }),
    { return_timestamps: false, language: "de", task: "translate" },
  );
  assert.deepEqual(
    buildPipelineOptions("Xenova/whisper-tiny", null),
    { return_timestamps: false },
    "no language selection means no language option",
  );
});

test("the shipped model transcribes without a language option and reports the engine", async () => {
  const worker = startSttWorker();
  const loaded = await worker.initialize();
  assert.equal(loaded.payload.success, true);

  await worker.dispatch({
    type: "PROCESS_AUDIO",
    id: "audio-1",
    payload: { audioData: AUDIO, type: "final", config: { sampleRate: 16000 }, options: { language: "en" } },
  });

  const result = await worker.waitForMessage((m) => m.id === "audio-1");
  assert.equal(result.type, "RESULT");
  assert.equal(result.payload.text, "hello world");
  assert.equal(result.payload.status, "completed");
  assert.equal(result.payload.engine, "whisper");
  assert.equal(result.payload.isPartial, false);

  const [{ opts }] = worker.calls;
  assert.equal("language" in opts, false, "the .en checkpoint must not receive language");
  assert.equal("task" in opts, false);
  assert.equal(opts.return_timestamps, false);
});

test("a multilingual model receives the requested language", async () => {
  const worker = startSttWorker({ model: "Xenova/whisper-tiny" });
  await worker.initialize();

  await worker.dispatch({
    type: "PROCESS_AUDIO",
    id: "audio-de",
    payload: { audioData: AUDIO, type: "final", config: { sampleRate: 16000 }, options: { language: "de" } },
  });

  await worker.waitForMessage((m) => m.id === "audio-de");
  const [{ opts }] = worker.calls;
  assert.equal(opts.language, "de");
  assert.equal("task" in opts, false);
});

test("an empty transcript is reported as empty, not as a success", async () => {
  const worker = startSttWorker({ respond: () => ({ text: "   " }) });
  await worker.initialize();

  await worker.dispatch({
    type: "PROCESS_AUDIO",
    id: "silence",
    payload: { audioData: AUDIO, type: "final", config: { sampleRate: 16000 } },
  });

  const result = await worker.waitForMessage((m) => m.id === "silence");
  assert.equal(result.type, "RESULT");
  assert.equal(result.payload.text, "");
  assert.equal(result.payload.status, "empty");
  assert.equal(result.payload.reason, "no_speech");
  assert.notEqual(result.payload.status, "completed");
});

test("FINALIZE with no buffered audio reports empty instead of success", async () => {
  const worker = startSttWorker();
  await worker.initialize();

  await worker.dispatch({ type: "FINALIZE", id: "fin", payload: {} });
  const result = await worker.waitForMessage((m) => m.id === "fin");
  assert.equal(result.payload.status, "empty");
  assert.equal(result.payload.isFinal, true);
});

test("a model that fails to load reports MODEL_LOAD_FAILED and never transcribes", async () => {
  const worker = startSttWorker({
    failLoad: true,
  });
  const loaded = await worker.initialize();
  assert.equal(loaded.payload.success, false);
  assert.equal(loaded.payload.code, "MODEL_LOAD_FAILED");
  assert.equal(loaded.payload.engine, "whisper");

  await worker.dispatch({
    type: "PROCESS_AUDIO",
    id: "after-failure",
    payload: { audioData: AUDIO, type: "final", config: { sampleRate: 16000 } },
  });

  const error = await worker.waitForMessage((m) => m.id === "after-failure");
  assert.equal(error.type, "ERROR");
  assert.equal(error.payload.code, "MODEL_LOAD_FAILED");
  assert.equal(error.payload.engine, "whisper");
  assert.equal(worker.calls.length, 0, "no pipeline call without a loaded model");
});

test("a failing transcription reports TRANSCRIPTION_FAILED", async () => {
  const worker = startSttWorker({
    respond: () => {
      throw new Error("onnx run failed");
    },
  });
  await worker.initialize();

  await worker.dispatch({
    type: "PROCESS_AUDIO",
    id: "boom",
    payload: { audioData: AUDIO, type: "final", config: { sampleRate: 16000 } },
  });

  const error = await worker.waitForMessage((m) => m.id === "boom");
  assert.equal(error.type, "ERROR");
  assert.equal(error.payload.code, "TRANSCRIPTION_FAILED");
  assert.equal(error.payload.engine, "whisper");
});
