// LLM Worker - local text generation for offline AI responses.
// Resolves every model file from /models/ only: remote resolution is disabled,
// so a missing installation fails loudly instead of downloading from the network.
// Installed by `npm run models:fetch` (see models/manifest.json).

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

console.log("LLM Worker: Script starting to load...");

const MODEL_TIER = "lite";
const MODEL_ID = "Xenova/flan-t5-small";
const LOCAL_MODEL_PATH = "/models/";
// The exact file set Transformers.js 2.17.2 requests for this encoder-decoder
// model. Kept in sync with models/manifest.json (asserted by tests/modelsManifest.test.mjs).
const MODEL_FILES = [
  "config.json",
  "generation_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
];
// Installed model files live in a cache owned by the service worker
// (public/sw.js); the worker reads it directly so a preflight succeeds offline
// even before the service worker answers a probe. The name carries the pinned
// revision, so weights cached for an older model never count as installed.
const MODEL_REVISION = "311454e8";
const MODEL_CACHE = `voice-assistant-models-${MODEL_REVISION}`;
const ERROR_CODES = {
  NOT_INSTALLED: "MODEL_NOT_INSTALLED",
  CORRUPT: "MODEL_CORRUPT",
  LOAD_FAILED: "MODEL_LOAD_FAILED",
  NOT_LOADED: "MODEL_NOT_LOADED",
  PROBE_FAILED: "MODEL_PROBE_FAILED",
  BUSY: "GENERATION_BUSY",
  TIMEOUT: "GENERATION_TIMEOUT",
};
const INSTALL_HINT = "Run `npm run models:fetch` to install it.";
// A single generation may not exceed this; kept below the client's own deadline
// so the worker reports the timeout instead of the client giving up first.
const GENERATION_TIMEOUT_MS = 120000;
const GENERATION_PARAMS = {
  max_new_tokens: 256,
  temperature: 0.7,
  do_sample: true,
  top_p: 0.95,
};

let generator = null;
let isLoading = false;
let isLoaded = false;
let loadedModel = null;
let loadError = null;
// The pipeline is one WASM instance and cannot interleave calls, so at most one
// generation runs at a time. While a generation is active this holds its token;
// `settled` marks a generation whose reply nobody wants any more (timeout or
// unload), so its late RESULT is dropped instead of reaching the page.
let activeGeneration = null;

setTimeout(() => {
  console.log("LLM Worker: Heartbeat - worker is alive");
  self.postMessage({
    type: "WORKER_READY",
    payload: { ready: true, timestamp: Date.now() },
  });
}, 10);

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function modelFileUrl(file) {
  return `${LOCAL_MODEL_PATH}${MODEL_ID}/${file}`;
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
    return Boolean(await cache.match(url));
  } catch {
    return null;
  }
}

/**
 * Probes one model file without downloading it.
 * - `present`  the file is in the model cache, or the server answered 200
 * - `missing`  the server answered 404/410: the model really is not installed
 * - `unknown`  the probe itself failed (offline, server error), so existence
 *              cannot be decided — this must never be reported as "not installed"
 */
async function probeModelFile(url) {
  if (await cachedModelFile(url)) return { state: "present", source: "cache" };

  let response;
  try {
    response = await fetch(url, { method: "HEAD", cache: "no-store" });
  } catch {
    return { state: "unknown", reason: "the network is unreachable" };
  }

  if (response.ok) return { state: "present", source: "network" };
  if (response.status === 404 || response.status === 410) return { state: "missing" };
  return { state: "unknown", reason: `the server answered HTTP ${response.status}` };
}

/** Resolves to `{ missing, unknown }` — two lists, because they need different advice. */
async function inspectModelFiles() {
  const missing = [];
  const unknown = [];
  for (const file of MODEL_FILES) {
    const probe = await probeModelFile(modelFileUrl(file));
    if (probe.state === "missing") missing.push(file);
    if (probe.state === "unknown") unknown.push(`${file} (${probe.reason})`);
  }
  return { missing, unknown };
}

async function loadTransformers() {
  let TransformersModule;
  try {
    TransformersModule = await import("/vendor/transformers.min.js");
  } catch {
    throw codedError(
      ERROR_CODES.LOAD_FAILED,
      "Transformers.js vendor file not found. Ensure /vendor/transformers.min.js exists for offline use.",
    );
  }

  const Transformers = self.Transformers || TransformersModule;
  const pipeline = Transformers?.pipeline;
  if (!pipeline) {
    throw codedError(ERROR_CODES.LOAD_FAILED, "Transformers.js failed to initialize");
  }

  // Point the ONNX WASM backend at the local vendor copy.
  const env = Transformers.env;
  if (env?.backends?.onnx?.wasm) {
    env.backends.onnx.wasm.wasmPaths = "/vendor/";
  }
  if (env) {
    // Local-only resolution: no silent download from the Hugging Face Hub.
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.localModelPath = LOCAL_MODEL_PATH;
    // The service worker owns model caching (public/sw.js MODEL_CACHE). Left on,
    // the bundle opens a second `transformers-cache` holding the same weights,
    // doubling storage and leaving the preflight and the pipeline disagreeing.
    env.useBrowserCache = false;
  }
  return { pipeline, env };
}

async function loadModel() {
  if (isLoading) return;
  if (isLoaded && generator) {
    self.postMessage({
      type: "LOAD_STATUS",
      payload: { status: "ready", model: MODEL_ID, tier: MODEL_TIER, progress: 1 },
    });
    return;
  }

  isLoading = true;
  loadError = null;
  let preflightPassed = false;

  try {
    self.postMessage({
      type: "LOAD_STATUS",
      payload: { status: "loading", model: MODEL_ID, tier: MODEL_TIER, progress: 0 },
    });

    const { missing, unknown } = await inspectModelFiles();
    if (unknown.length > 0) {
      throw codedError(
        ERROR_CODES.PROBE_FAILED,
        `Could not check whether the local AI model (${MODEL_ID}) is installed: ${unknown.join("; ")}. ` +
          "Check the connection once to let the service worker cache the weights, or run `npm run models:fetch`.",
      );
    }
    if (missing.length > 0) {
      throw codedError(
        ERROR_CODES.NOT_INSTALLED,
        `Local AI model (${MODEL_ID}) is not installed. Missing: ${missing.join(", ")}. ${INSTALL_HINT}`,
      );
    }
    preflightPassed = true;

    const { pipeline } = await loadTransformers();

    generator = await pipeline("text2text-generation", MODEL_ID, {
      quantized: true,
      progress_callback: (progress) => {
        if (progress.status === "progress" || progress.status === "download") {
          self.postMessage({
            type: "LOAD_STATUS",
            payload: {
              status: "downloading",
              model: MODEL_ID,
              tier: MODEL_TIER,
              progress: progress.progress || 0,
              loaded: progress.loaded || 0,
              total: progress.total || 0,
            },
          });
        }
      },
    });

    isLoaded = true;
    loadedModel = MODEL_ID;
    self.postMessage({
      type: "LOAD_STATUS",
      payload: { status: "ready", model: MODEL_ID, tier: MODEL_TIER, progress: 1 },
    });
  } catch (error) {
    const code =
      error.code ||
      (preflightPassed ? ERROR_CODES.CORRUPT : ERROR_CODES.LOAD_FAILED);
    loadError = { code, message: error.message };
    console.error("LLM Worker: Model loading failed:", code, error.message);
    self.postMessage({
      type: "LOAD_STATUS",
      payload: {
        status: "error",
        model: MODEL_ID,
        tier: MODEL_TIER,
        code,
        error: error.message,
      },
    });
  } finally {
    isLoading = false;
  }
}

function formatPrompt(text, history) {
  if (!history || history.length === 0) {
    return `Below is an instruction that describes a task. Write a response that appropriately completes the request.\n\n### Instruction:\n${text}\n\n### Response:\n`;
  }

  let prompt = "Below is a conversation between a user and an AI assistant.\n\n";
  const recent = history.slice(-6);
  for (const msg of recent) {
    const role = msg.role === "user" ? "User" : "Assistant";
    prompt += `${role}: ${msg.content}\n`;
  }
  prompt += `User: ${text}\nAssistant:`;
  return prompt;
}

self.addEventListener("message", async (event) => {
  const { type, payload, id } = event.data;

  if (type === "INITIALIZE") {
    if (isLoaded) {
      self.postMessage({ type: "INITIALIZED", payload: { model: loadedModel }, id });
      return;
    }
    self.postMessage({ type: "INITIALIZED", id, payload: { status: "loading" } });
    await loadModel();
    self.postMessage({
      type: "INITIALIZED",
      id,
      payload: {
        status: isLoaded ? "ready" : "error",
        model: loadedModel,
        code: loadError?.code,
        error: loadError?.message,
      },
    });
  }

  if (type === "GENERATE") {
    if (!isLoaded || !generator) {
      self.postMessage({
        type: "ERROR",
        payload: {
          error: loadError
            ? loadError.message
            : "The local AI model is not loaded. Load it first.",
          code: loadError ? loadError.code : ERROR_CODES.NOT_LOADED,
        },
        id,
      });
      return;
    }
    if (activeGeneration) {
      self.postMessage({
        type: "ERROR",
        payload: {
          error: "The local AI model is still answering the previous request. Wait for it to finish.",
          code: ERROR_CODES.BUSY,
        },
        id,
      });
      return;
    }

    const generation = { id, settled: false };
    activeGeneration = generation;
    const timeout = setTimeout(() => {
      // The model call itself cannot be interrupted, so the slot stays taken
      // until it returns; the late result is dropped by the settled check below.
      if (generation.settled) return;
      generation.settled = true;
      console.warn(`LLM Worker: Generation timed out after ${GENERATION_TIMEOUT_MS} ms`);
      self.postMessage({
        type: "ERROR",
        payload: {
          error: "Generation timed out. The local model is still busy; remove and reload it if this repeats.",
          code: ERROR_CODES.TIMEOUT,
        },
        id,
      });
    }, GENERATION_TIMEOUT_MS);

    try {
      const { text, history = [] } = payload;
      const prompt = formatPrompt(text, history);
      const result = await generator(prompt, GENERATION_PARAMS);
      if (generation.settled) return;

      let full = result[0]?.generated_text || "";

      let response = full;
      const marker = full.indexOf("### Response:\n");
      if (marker !== -1) {
        response = full.slice(marker + "### Response:\n".length).trim();
      }
      const convMarker = full.lastIndexOf("Assistant:");
      if (convMarker !== -1 && marker === -1) {
        response = full.slice(convMarker + "Assistant:".length).trim();
      }

      generation.settled = true;
      self.postMessage({
        type: "RESULT",
        payload: { text: response || full.trim() },
        id,
      });
    } catch (error) {
      if (generation.settled) return;
      generation.settled = true;
      self.postMessage({ type: "ERROR", payload: { error: error.message }, id });
    } finally {
      clearTimeout(timeout);
      if (activeGeneration === generation) activeGeneration = null;
    }
  }

  if (type === "UNLOAD") {
    // Free the pipeline and its WASM heap, and abandon any generation still in
    // flight: its token is settled, so its result is never posted.
    if (activeGeneration) {
      activeGeneration.settled = true;
      activeGeneration = null;
    }
    if (generator && typeof generator.dispose === "function") {
      try {
        await generator.dispose();
      } catch (error) {
        console.warn("LLM Worker: Pipeline dispose failed:", error?.message || error);
      }
    }
    generator = null;
    isLoaded = false;
    isLoading = false;
    loadedModel = null;
    loadError = null;
    console.log("LLM Worker: Model unloaded");
    self.postMessage({ type: "UNLOADED", id, payload: { isLoaded: false } });
  }

  if (type === "GET_STATUS") {
    self.postMessage({
      type: "STATUS",
      payload: { isLoaded, isLoading, model: loadedModel, tier: MODEL_TIER, error: loadError },
      id,
    });
  }

  if (type !== "INITIALIZE" && type !== "GENERATE" && type !== "GET_STATUS" && type !== "UNLOAD") {
    self.postMessage({ type: "ERROR", id, payload: { error: `Unknown message type: ${type}` } });
  }
});
