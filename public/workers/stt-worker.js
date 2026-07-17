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

    const createPipeline = (self.Transformers || TransformersModule)?.pipeline;
    if (!createPipeline) throw new Error("Transformers.js pipeline not available");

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

async function transcribeAudio(audioData) {
  if (!pipeline || !isLoaded) return "";
  try {
    const result = await pipeline(audioData, {
      language: "en",
      return_timestamps: false,
      chunk_length_s: 30,
      stride_length_s: 5,
    });
    return (result.text || "").trim();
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
            const text = await transcribeAudio(combined);
            self.postMessage({ type: "RESULT", id, payload: { text, isPartial: false, status: "completed" } });
          } else {
            const text = await transcribeAudio(data);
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
          finalText = await transcribeAudio(combined);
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
