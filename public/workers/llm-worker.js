// LLM Worker - Local text generation for offline AI responses
// Uses Transformers.js + LaMini-Flan-T5-248M for in-browser inference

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

let generator = null;
let isLoading = false;
let isLoaded = false;
const PRIMARY_MODEL = "Xenova/LaMini-Flan-T5-248M";
const FALLBACK_MODEL = "Xenova/t5-small";
let loadedModel = null;

setTimeout(() => {
  console.log("LLM Worker: Heartbeat - worker is alive");
  self.postMessage({
    type: "WORKER_READY",
    payload: { ready: true, timestamp: Date.now() },
  });
}, 10);

async function loadModel(modelPath) {
  if (isLoading) return;
  isLoading = true;

  try {
    self.postMessage({
      type: "LOAD_STATUS",
      payload: { status: "loading", model: modelPath, progress: 0 },
    });

    let TransformersModule;
    try {
      TransformersModule = await import("/vendor/transformers.min.js");
    } catch {
      throw new Error("Transformers.js vendor file not found. Ensure /vendor/transformers.min.js exists for offline use.");
    }

    const Transformers = self.Transformers || TransformersModule;
    const pipeline = Transformers?.pipeline;
    if (!pipeline) {
      throw new Error("Transformers.js failed to initialize");
    }

    // Point ONNX WASM backend to local vendor copy
    const env = Transformers.env;
    if (env?.backends?.onnx?.wasm) {
      env.backends.onnx.wasm.wasmPaths = "/vendor/";
    }
    if (env) {
      env.allowLocalModels = false;
    }

    generator = await pipeline("text2text-generation", modelPath, {
      progress_callback: (progress) => {
        if (progress.status === "progress" || progress.status === "download") {
          self.postMessage({
            type: "LOAD_STATUS",
            payload: {
              status: "downloading",
              model: modelPath,
              progress: progress.progress || 0,
              loaded: progress.loaded || 0,
              total: progress.total || 0,
            },
          });
        }
      },
    });

    isLoaded = true;
    loadedModel = modelPath;
    self.postMessage({
      type: "LOAD_STATUS",
      payload: { status: "ready", model: modelPath, progress: 1 },
    });
  } catch (error) {
    console.error("LLM Worker: Model loading failed:", error.message);
    self.postMessage({
      type: "LOAD_STATUS",
      payload: { status: "error", model: modelPath, error: error.message },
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
    await loadModel(PRIMARY_MODEL);
    if (!isLoaded) {
      console.log("LLM Worker: Primary model failed, trying fallback...");
      await loadModel(FALLBACK_MODEL);
    }
    self.postMessage({ type: "INITIALIZED", id, payload: { status: isLoaded ? "ready" : "error", model: loadedModel } });
  }

  if (type === "GENERATE") {
    if (!isLoaded) {
      self.postMessage({ type: "ERROR", payload: { error: "Model not loaded" }, id });
      return;
    }
    const timeout = setTimeout(() => {
    self.postMessage({ type: "ERROR", payload: { error: "Generation timed out" }, id });
  }, 120000);

    try {
      const { text, history = [] } = payload;
      const prompt = formatPrompt(text, history);
      const result = await generator(prompt, {
        max_new_tokens: 256, temperature: 0.7, do_sample: true, top_p: 0.95,
      });
      clearTimeout(timeout);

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

      self.postMessage({
        type: "RESULT",
        payload: { text: response || full.trim() },
        id,
      });
    } catch (error) {
      clearTimeout(timeout);
      self.postMessage({ type: "ERROR", payload: { error: error.message }, id });
    }
  }

  if (type === "GET_STATUS") {
    self.postMessage({
      type: "STATUS",
      payload: { isLoaded, isLoading, model: loadedModel },
      id,
    });
  }

  if (type !== "INITIALIZE" && type !== "GENERATE" && type !== "GET_STATUS") {
    self.postMessage({ type: "ERROR", id, payload: { error: `Unknown message type: ${type}` } });
  }
});
