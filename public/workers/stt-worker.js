// STT Worker - local Whisper speech recognition for offline use.
// Resolves every model file from /models/ only: remote resolution is disabled,
// so a missing installation fails loudly instead of downloading from the network.
const originalWarn = console.warn;
console.warn = function (...args) {
  const message = args.join(" ");
  if (
    message.includes("CleanUnusedInitializersAndNodeArgs") ||
    message.includes("Removing initializer")
  ) {
    return;
  }
  originalWarn.apply(console, args);
};

let pipeline = null;
let isLoaded = false;
let isLoading = false;
let loadError = null;
let audioBuffer = [];

const MODEL_TIER = "stt-lite";
const STT_MODEL = "Xenova/whisper-tiny.en";
const LOCAL_MODEL_PATH = "/models/";
// The exact file set Transformers.js 2.17.2 requests for this seq2seq model:
// config + generation_config + the five tokenizer/feature files. Sizes come from
// models/manifest.json (kept in sync by tests/sttManifest.test.mjs) and let the
// preflight tell an incomplete install from a missing one.
const MODEL_FILES = [
  { path: "config.json", bytes: 2202 },
  { path: "generation_config.json", bytes: 1590 },
  { path: "preprocessor_config.json", bytes: 339 },
  { path: "tokenizer.json", bytes: 2128494 },
  { path: "tokenizer_config.json", bytes: 835 },
  { path: "onnx/encoder_model_quantized.onnx", bytes: 10124913 },
  { path: "onnx/decoder_model_merged_quantized.onnx", bytes: 30727382 },
];
// Installed weights live in a cache owned by the service worker (public/sw.js);
// the worker reads it directly so a preflight succeeds offline even before the
// service worker answers a probe. The name carries the pinned revision, so
// weights cached for an older model never count as installed.
const MODEL_REVISION = "79fb389f";
const MODEL_CACHE = `voice-assistant-stt-models-${MODEL_REVISION}`;
const ERROR_CODES = {
  NOT_INSTALLED: "MODEL_NOT_INSTALLED",
  CORRUPT: "MODEL_CORRUPT",
  PROBE_FAILED: "MODEL_PROBE_FAILED",
  LOAD_FAILED: "MODEL_LOAD_FAILED",
  NOT_READY: "MODEL_NOT_READY",
  TRANSCRIPTION_FAILED: "TRANSCRIPTION_FAILED",
};
const INSTALL_HINT = "Run `npm run models:fetch -- --tier stt-lite` to install it.";
const STT_ENGINE = "whisper";

// `.en` checkpoints are English-only and have no language token in their
// decoder prompt. Passing `language` makes transformers.js prepend `<|en|>`,
// which conflicts with their forced_decoder_ids; multilingual checkpoints need
// the option. `requested` is the caller's { language, task } selection.
function buildPipelineOptions(modelId, requested) {
  const options = { return_timestamps: false };
  if (isEnglishOnlyModel(modelId)) return options;
  if (requested && requested.language) options.language = requested.language;
  if (requested && requested.task) options.task = requested.task;
  return options;
}

function isEnglishOnlyModel(modelId) {
  return /\.en$/i.test(String(modelId || ""));
}

function codedError(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

function postResult(id, result, extra) {
  const payload = Object.assign(
    {
      text: result.text,
      isPartial: false,
      isFinal: false,
      status: result.status,
      engine: STT_ENGINE,
    },
    extra || {},
  );
  if (result.reason) payload.reason = result.reason;
  self.postMessage({ type: "RESULT", id, payload });
}

function modelFileUrl(file) {
  return `${LOCAL_MODEL_PATH}${STT_MODEL}/${file}`;
}

/**
 * True when the file is already in the service worker's model cache for the
 * pinned revision. Returns null when Cache Storage cannot be consulted, so
 * callers can tell "not cached" apart from "cannot tell".
 */
async function cachedModelFile(url) {
  if (typeof caches === "undefined" || !caches?.keys) return null;
  try {
    const names = await caches.keys();
    if (!names.includes(MODEL_CACHE)) return false;
    const cache = await caches.open(MODEL_CACHE);
    const response = await cache.match(url);
    if (!response) return false;
    return { bytes: contentLength(response) };
  } catch {
    return null;
  }
}

/** Declared byte length of a response, or null when it does not say. */
function contentLength(response) {
  const header = response && response.headers && response.headers.get("content-length");
  if (!header) return null;
  const value = Number(header);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Probes one model file without downloading it.
 * - `present`  the file is in the model cache, or the server answered 200
 * - `missing`  the server answered 404/410: the model really is not installed
 * - `unknown`  the probe itself failed (offline, server error), so existence
 *              cannot be decided — this must never be reported as "not installed"
 * `bytes` carries the declared length when the answer includes one, so the
 * caller can spot a truncated download.
 */
async function probeModelFile(url) {
  const cached = await cachedModelFile(url);
  if (cached) return { state: "present", source: "cache", bytes: cached.bytes };

  let response;
  try {
    response = await fetch(url, { method: "HEAD", cache: "no-store" });
  } catch {
    return { state: "unknown", reason: "the network is unreachable" };
  }

  if (response.ok) return { state: "present", source: "network", bytes: contentLength(response) };
  if (response.status === 404 || response.status === 410) {
    return { state: "missing", status: response.status };
  }
  return { state: "unknown", reason: `the probe answered HTTP ${response.status}` };
}

/**
 * Checks the whole file set before Transformers.js touches it, so an
 * uninstalled or truncated model is reported as such instead of surfacing a
 * vendor stack trace. `missing` and `corrupt` win over `unknown`: a 404 is
 * decisive even if another file could not be probed, and a file whose declared
 * length disagrees with the manifest is damaged however the rest probed. Runs
 * only in a real worker scope, where `self.location` exists — the Node test
 * harness loads this file without one.
 */
async function preflightModel() {
  if (typeof self === "undefined" || !self.location || typeof fetch !== "function") {
    return { state: "skipped" };
  }

  const missing = [];
  const corrupt = [];
  const unknown = [];
  for (const file of MODEL_FILES) {
    const probe = await probeModelFile(modelFileUrl(file.path));
    if (probe.state === "missing") missing.push(file.path);
    else if (probe.state === "present" && probe.bytes !== null && probe.bytes !== file.bytes) {
      corrupt.push({ path: file.path, expected: file.bytes, actual: probe.bytes });
    } else if (probe.state === "unknown") {
      unknown.push({ path: file.path, reason: probe.reason });
    }
  }

  if (missing.length > 0) return { state: "missing", files: missing };
  if (corrupt.length > 0) return { state: "corrupt", files: corrupt };
  if (unknown.length > 0) {
    return { state: "unknown", file: unknown[0].path, reason: unknown[0].reason };
  }
  return { state: "present" };
}

self.postMessage({ type: "WORKER_READY", payload: { ready: true, timestamp: Date.now() } });

async function loadModel() {
  // A second INITIALIZE while the model is loading joins the first attempt
  // instead of starting a parallel pipeline.
  if (isLoading) return;

  isLoading = true;
  isLoaded = false;
  loadError = null;

  try {
    self.postMessage({ type: "LOAD_STATUS", payload: { status: "loading", progress: 0 } });

    const preflight = await preflightModel();
    if (preflight.state === "missing") {
      throw codedError(
        ERROR_CODES.NOT_INSTALLED,
        `The local Whisper model is not installed (${preflight.files.join(", ")}). ${INSTALL_HINT}`,
      );
    }
    if (preflight.state === "corrupt") {
      const first = preflight.files[0];
      throw codedError(
        ERROR_CODES.CORRUPT,
        `The installed Whisper model is incomplete (${first.path} is ${first.actual} bytes, expected ${first.expected}). Repair it with \`npm run models:fetch -- --tier stt-lite --force\`.`,
      );
    }
    if (preflight.state === "unknown") {
      throw codedError(
        ERROR_CODES.PROBE_FAILED,
        `Could not check the local Whisper model because ${preflight.reason}. Check the installation with \`npm run models:verify:stt\` and retry.`,
      );
    }

    let TransformersModule;
    let vendorError = null;
    try {
      TransformersModule = await import("/vendor/transformers.min.js");
    } catch (error) {
      vendorError = error;
    }
    if (vendorError) {
      throw codedError(
        ERROR_CODES.LOAD_FAILED,
        "Transformers.js vendor file not found. Ensure /vendor/transformers.min.js exists for offline use.",
      );
    }

    const Transformers = self.Transformers || TransformersModule;
    const createPipeline = Transformers?.pipeline;
    if (!createPipeline) {
      throw codedError(ERROR_CODES.LOAD_FAILED, "Transformers.js pipeline not available");
    }

    const env = Transformers.env;
    if (env) {
      // Point the ONNX WASM backend at the local vendor copy so nothing is
      // fetched from a CDN, and resolve weights from /models/ only.
      if (env.backends?.onnx?.wasm) env.backends.onnx.wasm.wasmPaths = "/vendor/";
      env.allowLocalModels = true;
      env.allowRemoteModels = false;
      // The service worker owns model caching (its cache is revision-keyed), so
      // a second transformers.js cache must not duplicate ~41 MiB of weights.
      env.useBrowserCache = false;
      env.localModelPath = LOCAL_MODEL_PATH;
    }

    try {
      pipeline = await createPipeline("automatic-speech-recognition", STT_MODEL, {
        quantized: true,
        progress_callback: (progress) => {
          if (progress.status === "progress" || progress.status === "done") {
            self.postMessage({
              type: "LOAD_STATUS",
              payload: {
                status: "loading",
                progress: progress.status === "done" ? 1 : progress.progress || 0,
                loaded: progress.loaded,
                total: progress.total,
              },
            });
          }
        },
      });
    } catch (error) {
      console.error("STT Worker: pipeline initialization failed:", error);
      throw codedError(
        ERROR_CODES.LOAD_FAILED,
        "The local Whisper model failed to load. Retry, or repair it with `npm run models:fetch -- --tier stt-lite --force`.",
      );
    }

    isLoaded = true;
    self.postMessage({ type: "MODEL_LOADED", payload: { success: true, model: STT_MODEL, revision: MODEL_REVISION, engine: STT_ENGINE } });
    self.postMessage({ type: "LOAD_STATUS", payload: { status: "ready", progress: 1 } });
  } catch (error) {
    const code = (error && error.code) || ERROR_CODES.LOAD_FAILED;
    loadError = { code, message: (error && error.message) || code };
    pipeline = null;
    console.error("STT Worker: Model loading failed:", code, loadError.message);
    self.postMessage({ type: "LOAD_STATUS", payload: { status: "error", error: loadError.message, code, engine: STT_ENGINE } });
    self.postMessage({ type: "MODEL_LOADED", payload: { success: false, error: loadError.message, code, engine: STT_ENGINE } });
  } finally {
    isLoading = false;
  }
}

async function unloadModel() {
  audioBuffer = [];
  const previous = pipeline;
  pipeline = null;
  isLoaded = false;
  loadError = null;

  if (previous && typeof previous.dispose === "function") {
    try {
      await previous.dispose();
    } catch (error) {
      console.warn("STT Worker: pipeline dispose failed:", error && error.message);
    }
  }

  self.postMessage({ type: "UNLOADED", payload: { success: true, model: STT_MODEL, engine: STT_ENGINE } });
}

async function transcribeAudio(audioData, sampleRate, requestedOptions) {
  // A failed installation or load is reported with its own code so the page can
  // say what is wrong instead of a generic "no speech".
  if (loadError) throw codedError(loadError.code, loadError.message);
  if (!pipeline || !isLoaded) throw codedError(ERROR_CODES.NOT_READY, ERROR_CODES.NOT_READY);
  const started = Date.now();
  try {
    console.log("STT Worker: transcribing", {
      samples: audioData.length,
      sampleRate: sampleRate || "not provided",
      durationSec: Number((audioData.length / (sampleRate || 16000)).toFixed(2)),
    });

    const result = await pipeline(
      audioData,
      buildPipelineOptions(STT_MODEL, requestedOptions),
    );
    const text = ((result && result.text) || "").trim();

    console.log("STT Worker: transcription finished", {
      elapsedMs: Date.now() - started,
      characters: text.length,
      status: text ? "completed" : "empty",
    });

    // An empty transcript is reported as such, never as a success.
    if (!text) return { text: "", status: "empty", reason: "no_speech" };
    return { text, status: "completed" };
  } catch (err) {
    console.error("STT Worker: Transcribe error:", err);
    if (err && err.code) throw err;
    throw codedError(ERROR_CODES.TRANSCRIPTION_FAILED, err && err.message);
  }
}

self.addEventListener("message", async (event) => {
  const { type, payload, id } = event.data;

  try {
    switch (type) {
      case "INITIALIZE":
        self.postMessage({ type: "INITIALIZED", id, payload: { status: "loading" } });
        loadModel();
        break;

      case "UNLOAD":
        await unloadModel();
        break;

      case "PROCESS_AUDIO":
        if (!payload.audioData) throw new Error("No audio data");
        const data = payload.audioData instanceof Float32Array ? payload.audioData : new Float32Array(payload.audioData);
        const sampleRate = (payload.config && payload.config.sampleRate) || 16000;

        if (payload.type === "chunk") {
          audioBuffer.push(data);
          self.postMessage({ type: "RESULT", id, payload: { text: "", isPartial: true, status: "buffering", engine: STT_ENGINE } });
        } else {
          if (audioBuffer.length > 0) {
            audioBuffer.push(data);
            const totalLen = audioBuffer.reduce((s, a) => s + a.length, 0);
            const combined = new Float32Array(totalLen);
            let offset = 0;
            for (const chunk of audioBuffer) { combined.set(chunk, offset); offset += chunk.length; }
            audioBuffer = [];
            postResult(id, await transcribeAudio(combined, sampleRate, payload.options));
          } else {
            postResult(id, await transcribeAudio(data, sampleRate, payload.options));
          }
        }
        break;

      case "FINALIZE":
        let finalText = "";
        let finalStatus = "completed";
        let finalReason;
        if (audioBuffer.length > 0) {
          const totalLen = audioBuffer.reduce((s, a) => s + a.length, 0);
          const combined = new Float32Array(totalLen);
          let offset = 0;
          for (const chunk of audioBuffer) { combined.set(chunk, offset); offset += chunk.length; }
          audioBuffer = [];
          const result = await transcribeAudio(combined, 16000, payload && payload.options);
          finalText = result.text;
          finalStatus = result.status;
          finalReason = result.reason;
        } else {
          finalStatus = "empty";
          finalReason = "no_speech";
        }
        postResult(id, { text: finalText, status: finalStatus, reason: finalReason }, { isFinal: true });
        break;

      case "GET_STATUS":
        self.postMessage({
          type: "STATUS",
          id,
          payload: {
            isLoaded,
            isLoading,
            model: STT_MODEL,
            revision: MODEL_REVISION,
            tier: MODEL_TIER,
            engine: STT_ENGINE,
            code: loadError?.code || null,
            error: loadError?.message || null,
          },
        });
        break;

      default:
        self.postMessage({ type: "ERROR", id, payload: { error: `Unknown message type: ${type}`, code: "STT_FAILED", engine: STT_ENGINE } });
    }
  } catch (error) {
    self.postMessage({ type: "ERROR", id, payload: { error: error.message, code: error.code || "STT_FAILED", engine: STT_ENGINE } });
  }
});
