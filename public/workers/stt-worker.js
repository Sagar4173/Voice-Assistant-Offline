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
let audioBuffer = [];

self.postMessage({ type: "WORKER_READY", payload: { ready: true, timestamp: Date.now() } });

async function loadModel() {
  try {
    self.postMessage({ type: "LOAD_STATUS", payload: { status: "loading", progress: 0 } });

    let TransformersModule;
    try {
      TransformersModule = await import("/vendor/transformers.min.js");
    } catch {
      throw new Error("Transformers.js vendor file not found. Ensure /vendor/transformers.min.js exists for offline use.");
    }

    const Transformers = self.Transformers || TransformersModule;
    const createPipeline = Transformers?.pipeline;
    if (!createPipeline) throw new Error("Transformers.js pipeline not available");

    // Point ONNX WASM backend to local vendor copy so we don't need CDN
    // (required for offline operation).
    const env = Transformers.env;
    if (env?.backends?.onnx?.wasm) {
      env.backends.onnx.wasm.wasmPaths = "/vendor/";
    }

    // Skip local /models/ 404s by disabling local model loading
    if (env) {
      env.allowLocalModels = false;
    }

    pipeline = await createPipeline("automatic-speech-recognition", "Xenova/whisper-tiny.en", {
      progress_callback: (progress) => {
        if (progress.status === "progress" || progress.status === "download") {
          self.postMessage({
            type: "LOAD_STATUS",
            payload: { status: "downloading", progress: progress.progress || 0, loaded: progress.loaded, total: progress.total },
          });
        }
      },
    });

    isLoaded = true;
    self.postMessage({ type: "MODEL_LOADED", payload: { success: true, model: "Xenova/whisper-tiny.en", engine: "whisper" } });
    self.postMessage({ type: "LOAD_STATUS", payload: { status: "ready", progress: 1 } });
  } catch (error) {
    console.error("STT Worker: Model loading failed:", error.message);
    self.postMessage({ type: "LOAD_STATUS", payload: { status: "error", error: error.message } });
    self.postMessage({ type: "MODEL_LOADED", payload: { success: false, error: error.message } });
  }
}

async function transcribeAudio(audioData, sampleRate) {
  if (!pipeline || !isLoaded) return "";
  try {
    console.log("STT Worker: transcribeAudio input stats:", {
      length: audioData.length,
      type: audioData.constructor.name,
      sampleRate: sampleRate || "not provided",
      firstFew: Array.from(audioData.slice(0, 10)).map(function(v) { return v.toFixed(6); }),
      maxVal: Math.max.apply(null, Array.from(audioData.slice(0, 1000).filter(function(v) { return isFinite(v); }))),
      minVal: Math.min.apply(null, Array.from(audioData.slice(0, 1000).filter(function(v) { return isFinite(v); }))),
    });

    var pipelineOpts = {
      language: "en",
      return_timestamps: false,
    };
    if (sampleRate) {
      pipelineOpts.sampling_rate = sampleRate;
    }

    var result = await pipeline(audioData, pipelineOpts);
    console.log("STT Worker: Pipeline result keys:", Object.keys(result));
    console.log("STT Worker: Pipeline result.text:", JSON.stringify(result.text));
    var text = (result && result.text) || "";
    return text.trim();
  } catch (err) {
    console.error("STT Worker: Transcribe error:", err);
    return "";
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

      case "PROCESS_AUDIO":
        if (!payload.audioData) throw new Error("No audio data");
        const data = payload.audioData instanceof Float32Array ? payload.audioData : new Float32Array(payload.audioData);
        const sampleRate = (payload.config && payload.config.sampleRate) || 16000;

        if (payload.type === "chunk") {
          audioBuffer.push(data);
          self.postMessage({ type: "RESULT", id, payload: { text: "", isPartial: true, status: "buffering" } });
        } else {
          if (audioBuffer.length > 0) {
            audioBuffer.push(data);
            const totalLen = audioBuffer.reduce((s, a) => s + a.length, 0);
            const combined = new Float32Array(totalLen);
            let offset = 0;
            for (const chunk of audioBuffer) { combined.set(chunk, offset); offset += chunk.length; }
            audioBuffer = [];
            const text = await transcribeAudio(combined, sampleRate);
            self.postMessage({ type: "RESULT", id, payload: { text, isPartial: false, status: "completed" } });
          } else {
            const text = await transcribeAudio(data, sampleRate);
            self.postMessage({ type: "RESULT", id, payload: { text, isPartial: false, status: "completed" } });
          }
        }
        break;

      case "FINALIZE":
        let finalText = "";
        if (audioBuffer.length > 0) {
          const totalLen = audioBuffer.reduce((s, a) => s + a.length, 0);
          const combined = new Float32Array(totalLen);
          let offset = 0;
          for (const chunk of audioBuffer) { combined.set(chunk, offset); offset += chunk.length; }
          audioBuffer = [];
          finalText = await transcribeAudio(combined, 16000);
        }
        self.postMessage({ type: "RESULT", id, payload: { text: finalText, isPartial: false, isFinal: true, status: "completed" } });
        break;

      case "GET_STATUS":
        self.postMessage({ type: "STATUS", id, payload: { isLoaded, model: "Xenova/whisper-tiny.en" } });
        break;

      default:
        self.postMessage({ type: "ERROR", id, payload: { error: `Unknown message type: ${type}` } });
    }
  } catch (error) {
    self.postMessage({ type: "ERROR", id, payload: { error: error.message } });
  }
});
