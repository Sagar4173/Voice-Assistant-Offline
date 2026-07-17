# Voice Assistant v2 Overhaul — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Fix broken offline ML components, add streaming Gemini, VAD, waveform, keyboard shortcuts, theme toggle, model download UX, conversation history, and security cleanup.

**Architecture:** Three-tier: (1) Web Speech API + Whisper Transformers.js for STT, (2) Gemini SSE streaming + local LLM fallback for AI, (3) Web Speech API TTS with streaming playback. All orchestrated via React hooks. IndexedDB for persistence.

**Tech Stack:** Next.js 16, TypeScript, Transformers.js 2.17.2, Web Speech API, IndexedDB, Web Workers, SSE.

## Global Constraints

- Must pass `npm run lint` and `npm run type-check`
- Must pass `npm run build`
- No new npm dependencies beyond what's already in `package.json`
- `@xenova/transformers` version must stay at `^2.17.2`
- All browser ML models loaded via Transformers.js (no binary files in repo)
- Remove all committed secrets from `.env`

---

### Task 1: Security Cleanup & Remove Dead Code

**Files:**
- Modify: `.env` — remove committed API key
- Modify: `.gitignore` — verify `.env` is listed (already present on line 27)
- Modify: `public/workers/tts-worker.js` — delete file
- Modify: `hooks/useWebWorkers.ts` — remove TTS worker init, remove ttsWorkerRef
- Modify: `utils/workerHelpers.ts` — remove TTS-related functions (`initializeTTSWorker`, `synthesizeSpeech`)
- Modify: `types/index.ts` — remove `TTSWorkerMessage`

- [ ] **Step 1: Remove committed API key from `.env`**

Replace `GEMINI_API_KEY` value with empty placeholder:
```
GEMINI_API_KEY=
```

- [ ] **Step 2: Delete `public/workers/tts-worker.js`**

- [ ] **Step 3: Remove TTS worker from `hooks/useWebWorkers.ts`**

Remove `ttsWorkerPath`, `ttsModelPath` from options. Remove `ttsWorkerRef`. Remove TTS init block (lines 112-137). Remove `ttsWorker` from return value. Remove `tts` from status types in `WorkerStatus` since we don't need to track it.

Change `WorkerStatus` to only track `stt`:
```typescript
export interface WorkerStatus {
  stt: "idle" | "initializing" | "ready" | "error" | "fallback";
}
```

Update `useWebWorkers.ts`:
```typescript
const [status, setStatus] = useState<{ stt: WorkerStatus['stt'] }>({ stt: "idle" });
```

Remove all `tts:` status references and TTS worker initialization code.

- [ ] **Step 4: Remove TTS types from `types/index.ts`**

Delete the `TTSWorkerMessage` interface.

- [ ] **Step 5: Remove TTS worker functions from `utils/workerHelpers.ts`**

Delete `initializeTTSWorker`, `synthesizeSpeech`, `TTSWorkerMessage` import, and `postWorkerMessage` usage for TTS.

- [ ] **Step 6: Verify `.env` is in `.gitignore`**

Confirm line 27 of `.gitignore` reads `.env`. If not, add it.

- [ ] **Step 7: Run lint and type-check**

Run: `npm run lint` and `npm run type-check`

---

### Task 2: Rewrite STT Worker — Real Whisper via Transformers.js

**Files:**
- Rewrite: `public/workers/stt-worker.js`
- Modify: `hooks/useWebWorkers.ts` — fix `processAudio` to not skip when status is fallback
- Modify: `utils/workerHelpers.ts` — increase init timeout to 60s
- Modify: `utils/webSpeechSTT.ts` — ensure fallback path works cleanly

**Interfaces:**
- Consumes: Task 1 (removed TTS dead code)
- Produces: STT worker that returns real transcriptions via Transformers.js pipeline

- [ ] **Step 1: Rewrite `public/workers/stt-worker.js`**

```javascript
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
let audioBuffer = []; // accumulate chunks for full utterance

// Send ready signal
self.postMessage({ type: "WORKER_READY", payload: { ready: true, timestamp: Date.now() } });

async function loadModel() {
  try {
    self.postMessage({ type: "LOAD_STATUS", payload: { status: "loading", progress: 0 } });

    let TransformersModule;
    try {
      TransformersModule = await import("/vendor/transformers.min.js");
    } catch {
      TransformersModule = await import(
        "https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/transformers.min.js"
      );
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
        loadModel().then(() => {
          self.postMessage({ type: "INITIALIZED", id, payload: { status: isLoaded ? "ready" : "error" } });
        });
        break;

      case "PROCESS_AUDIO":
        if (!payload.audioData) throw new Error("No audio data");
        const data = payload.audioData instanceof Float32Array ? payload.audioData : new Float32Array(payload.audioData);

        if (payload.type === "chunk") {
          audioBuffer.push(data);
          self.postMessage({ type: "RESULT", id, payload: { text: "", isPartial: true, status: "buffering" } });
        } else {
          // Final transcription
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
    }
  } catch (error) {
    self.postMessage({ type: "ERROR", id, payload: { error: error.message } });
  }
});
```

- [ ] **Step 2: Fix `processAudio` in `useWebWorkers.ts`**

Remove the early return when status is not "ready". Allow processing even in "fallback" status since the worker sends real results via `MODEL_LOADED`:

```typescript
const processAudio = useCallback(
  async (audioData: Float32Array, sampleRate: number = 16000): Promise<string> => {
    if (!sttWorkerRef.current) throw new Error("STT worker is not available");

    // Allow processing even if model hasn't loaded yet — worker will handle it
    return new Promise((resolve, reject) => {
      const worker = sttWorkerRef.current!;
      const messageId = Math.random().toString(36).substring(2);

      const handleMessage = (event: MessageEvent) => {
        const { type, payload, id } = event.data;
        if (id === messageId) {
          worker.removeEventListener("message", handleMessage);
          if (type === "RESULT") resolve(payload.text || "");
          else if (type === "ERROR") reject(new Error(payload.error || "STT processing failed"));
        }
      };

      worker.addEventListener("message", handleMessage);
      worker.postMessage({ type: "PROCESS_AUDIO", payload: { audioData, type: "final", config: { sampleRate } }, id: messageId });

      setTimeout(() => {
        worker.removeEventListener("message", handleMessage);
        reject(new Error("STT processing timeout"));
      }, 30000);
    });
  },
  [],
);
```

- [ ] **Step 3: Increase init timeout in `workerHelpers.ts`**

In `initializeSTTWorker`, change timeout from 15000 to 60000:
```typescript
await postWorkerMessage(worker, message, 60000);
```

- [ ] **Step 4: Verify with lint and type-check**

Run: `npm run lint && npm run type-check`

---

### Task 3: Fix LLM Worker — Verified Transformers.js Loading

**Files:**
- Modify: `public/workers/llm-worker.js`
- Modify: `hooks/useLocalLLM.ts`

- [ ] **Step 1: Fix model fallback chain in `llm-worker.js`**

The current code tries PRIMARY_MODEL, then FALLBACK_MODEL if primary fails. But it calls `loadModel(FALLBACK_MODEL)` regardless of `isLoaded` state. Fix:

```javascript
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
  // rest stays the same
});
```

- [ ] **Step 2: Add generation timeout to worker message handler in `llm-worker.js`**

In the GENERATE handler, add timeout:
```javascript
if (type === "GENERATE") {
  if (!isLoaded) {
    self.postMessage({ type: "ERROR", payload: { error: "Model not loaded" }, id });
    return;
  }
  const timeout = setTimeout(() => {
    self.postMessage({ type: "ERROR", payload: { error: "Generation timed out" }, id });
  }, 120000);

  try {
    const result = await generator(formatPrompt(payload.text, payload.history || []), {
      max_new_tokens: 256, temperature: 0.7, do_sample: true, top_p: 0.95,
    });
    clearTimeout(timeout);
    // ... rest same
  } catch (error) {
    clearTimeout(timeout);
    self.postMessage({ type: "ERROR", payload: { error: error.message }, id });
  }
}
```

- [ ] **Step 3: Run lint and type-check**

---

### Task 4: Streaming Gemini Responses (SSE)

**Files:**
- Create: `pages/api/chat-stream.ts` — new SSE endpoint
- Modify: `pages/api/chat.ts` — keep for non-streaming fallback
- Modify: `types/index.ts` — add StreamChunk type

- [ ] **Step 1: Create SSE endpoint `pages/api/chat-stream.ts`**

```typescript
import type { NextApiRequest, NextApiResponse } from "next";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).end();

  const { message, conversationHistory = [] } = req.body;
  if (!message || typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "Message required" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "API key not configured" });

  const geminiMessages = [];
  for (const msg of conversationHistory) {
    geminiMessages.push({ role: msg.role === "user" ? "user" : "model", parts: [{ text: msg.content }] });
  }
  geminiMessages.push({ role: "user", parts: [{ text: message }] });

  const MODELS = ["gemini-3.1-flash-lite", "gemini-3.5-flash", "gemini-2.0-flash"];

  const body = JSON.stringify({
    contents: geminiMessages,
    systemInstruction: {
      parts: [{ text: `You are a helpful, friendly, and knowledgeable AI voice assistant...` }],
    },
    generationConfig: { temperature: 0.7, topK: 40, topP: 0.95, maxOutputTokens: 2048 },
  });

  let geminiRes = null;
  for (const model of MODELS) {
    geminiRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
    });
    if (geminiRes.ok) break;
    if (geminiRes.status === 429 || geminiRes.status === 404) continue;
    break;
  }

  if (!geminiRes || !geminiRes.ok) {
    return res.status(503).json({ error: "AI service unavailable" });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  const reader = geminiRes.body?.getReader();
  if (!reader) { res.end(); return; }

  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6).trim();
        if (!data || data === "[DONE]") continue;

        try {
          const parsed = JSON.parse(data);
          const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text || "";
          if (text) {
            res.write(`data: ${JSON.stringify({ text })}\n\n`);
          }
        } catch { /* skip malformed */ }
      }
    }
  } catch (err) {
    console.error("SSE stream error:", err);
  }

  res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
  res.end();
}

export const config = { api: { bodyParser: { sizeLimit: "1mb" } } };
```

- [ ] **Step 2: Add StreamChunk type to `types/index.ts`**

```typescript
export interface StreamChunk {
  text?: string;
  done?: boolean;
  error?: string;
}
```

- [ ] **Step 3: Run lint and type-check**

---

### Task 5: Streaming TTS + Typewriter UI

**Files:**
- Modify: `pages/index.tsx` — integrate streaming response
- Modify: `components/EnhancedMessage.tsx` — typewriter effect
- Modify: `utils/ttsEngine.ts` — add streaming speak method
- Modify: `hooks/useWebWorkers.ts` — add streaming generate function

- [ ] **Step 1: Add streaming speak to `ttsEngine.ts`**

```typescript
async speakStream(text: string, options: TTSEngineOptions = {}): Promise<void> {
  if (!this.synthesis || !this.isInitialized) throw new Error("TTS not initialized");
  return new Promise((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text);
    if (options.rate !== undefined) utterance.rate = options.rate;
    if (options.pitch !== undefined) utterance.pitch = options.pitch;
    if (options.volume !== undefined) utterance.volume = options.volume;
    utterance.onend = () => resolve();
    utterance.onerror = (e) => reject(new Error(`TTS failed: ${e.error}`));
    this.synthesis!.speak(utterance);
  });
}
```

- [ ] **Step 2: Add streaming chat hook or function**

In the main page or a new hook, add function that calls SSE endpoint and accumulates text:

```typescript
async function sendStreamingMessage(
  message: string,
  history: Array<{ role: string; content: string }>,
  onToken: (text: string) => void,
  onDone: (fullText: string) => void,
  onError: (err: Error) => void,
): Promise<void> {
  try {
    const res = await fetch("/api/chat-stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, conversationHistory: history }),
    });
    if (!res.ok) { onError(new Error("Failed to get response")); return; }

    const reader = res.body?.getReader();
    if (!reader) { onError(new Error("No response body")); return; }

    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = JSON.parse(line.slice(6));
        if (data.done) { onDone(fullText); return; }
        if (data.text) { fullText += data.text; onToken(data.text); }
      }
    }
    onDone(fullText);
  } catch (err) {
    onError(err as Error);
  }
}
```

- [ ] **Step 3: Update `EnhancedMessage.tsx` for typewriter**

Add `isStreaming` prop. When true, content grows as tokens arrive. Use `useEffect` to animate updates smoothly.

- [ ] **Step 4: Wire up streaming in main page**

When user sends message, call `sendStreamingMessage`. On each `onToken`, append to the assistant message. When `onDone`, finalize and save to history.

---

### Task 6: Voice Activity Detection + Waveform

**Files:**
- Modify: `components/VoiceRecorder.tsx` — add VAD + waveform canvas
- Modify: `components/SettingsPanel.tsx` — add VAD sensitivity slider

- [ ] **Step 1: Add VAD to `VoiceRecorder.tsx`**

Use `AnalyserNode` from Web Audio API connected to the microphone stream. Track RMS level over a sliding window. If silent for 800ms, auto-stop.

```typescript
// Inside the recording logic
const analyserNodeRef = useRef<AnalyserNode | null>(null);
const animationFrameRef = useRef<number>(0);
const silenceStartRef = useRef<number>(0);
const SILENCE_THRESHOLD = 0.02; // configurable via settings
const SILENCE_TIMEOUT = 800; // ms

// In the audio processing loop:
function processAudioLevel() {
  if (!analyserNodeRef.current) return;
  const data = new Uint8Array(analyserNodeRef.current.frequencyBinCount);
  analyserNodeRef.current.getByteTimeDomainData(data);
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const value = (data[i] - 128) / 128;
    sum += value * value;
  }
  const rms = Math.sqrt(sum / data.length);
  setAudioLevel(rms);

  if (rms < SILENCE_THRESHOLD) {
    if (silenceStartRef.current === 0) silenceStartRef.current = Date.now();
    else if (Date.now() - silenceStartRef.current > SILENCE_TIMEOUT) stopRecording();
  } else {
    silenceStartRef.current = 0;
  }
  animationFrameRef.current = requestAnimationFrame(processAudioLevel);
}
```

- [ ] **Step 2: Add waveform canvas**

In `VoiceRecorder.tsx`, add a `<canvas>` element. Draw the waveform using `requestAnimationFrame` and the audio data from the analyser node. Use accent color gradient.

```typescript
// Canvas drawing
const canvasRef = useRef<HTMLCanvasElement>(null);
function drawWaveform() {
  const canvas = canvasRef.current;
  if (!canvas || !analyserNodeRef.current) return;
  const ctx = canvas.getContext("2d")!;
  const { width, height } = canvas;
  const data = new Uint8Array(analyserNodeRef.current.frequencyBinCount);
  analyserNodeRef.current.getByteTimeDomainData(data);

  ctx.clearRect(0, 0, width, height);
  ctx.beginPath();
  ctx.strokeStyle = "hsl(var(--accent))";
  ctx.lineWidth = 2;

  const sliceWidth = width / data.length;
  let x = 0;
  for (let i = 0; i < data.length; i++) {
    const v = (data[i] - 128) / 128;
    const y = (v * height) / 2 + height / 2;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
    x += sliceWidth;
  }
  ctx.stroke();
}
```

- [ ] **Step 3: Add VAD sensitivity to SettingsPanel**

Add a slider "Silence Threshold" in the Audio tab. Persist with `useUserPreferences`.

- [ ] **Step 4: Run build check**

---

### Task 7: Keyboard Shortcuts

**Files:**
- Create: `hooks/useKeyboardShortcuts.ts`
- Modify: `pages/index.tsx` — integrate hook

- [ ] **Step 1: Create `hooks/useKeyboardShortcuts.ts`**

```typescript
import { useEffect } from "react";

interface ShortcutMap {
  [key: string]: () => void;
}

export function useKeyboardShortcuts(shortcuts: ShortcutMap, enabled: boolean = true) {
  useEffect(() => {
    if (!enabled) return;
    function handleKeyDown(e: KeyboardEvent) {
      // Don't trigger when typing in input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.key === "Escape") shortcuts["Escape"]?.();
        return;
      }
      const key = e.key === " " ? "Space" : e.key;
      if (e.ctrlKey && key === "Enter") shortcuts["Ctrl+Enter"]?.();
      else if (e.ctrlKey && key === "k") shortcuts["Ctrl+k"]?.();
      else if (key === "t" && !e.ctrlKey && !e.metaKey) shortcuts["t"]?.();
      else if (key === "m" && !e.ctrlKey && !e.metaKey) shortcuts["m"]?.();
      else if (key === "Space") { e.preventDefault(); shortcuts["Space"]?.(); }
      else if (key === "Escape") shortcuts["Escape"]?.();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [shortcuts, enabled]);
}
```

- [ ] **Step 2: Wire shortcuts in main page**

```typescript
useKeyboardShortcuts({
  "Space": toggleRecording,
  "Escape": cancelRecording,
  "Ctrl+Enter": sendTextMessage,
  "Ctrl+k": focusSearch,
  "t": toggleTheme,
  "m": toggleMute,
});
```

---

### Task 8: Theme Toggle (Dark/Light)

**Files:**
- Modify: `components/SettingsPanel.tsx` — add theme toggle
- Modify: `hooks/useUserPreferences.ts` — persist theme
- Modify: `styles/globals.css` — ensure CSS variables support both themes

- [ ] **Step 1: Add theme to `useUserPreferences.ts`**

Add `theme: "dark" | "light"` to preferences. Save to localStorage. Apply class on `<html>` element.

- [ ] **Step 2: Add theme toggle UI**

In SettingsPanel Visual tab: toggle button for dark/light. Icon: Sun/Moon.

- [ ] **Step 3: Configure `globals.css` for both themes**

Ensure all colors use CSS variables that swap on `[data-theme="light"]`.

---

### Task 9: Model Download Progress in Settings

**Files:**
- Modify: `components/SettingsPanel.tsx` — add model management tab
- Modify: `hooks/useLocalLLM.ts` — expose download progress
- Modify: `hooks/useWebWorkers.ts` — expose STT model progress

- [ ] **Step 1: Expose load status from `useWebWorkers.ts`**

Add `sttModelStatus` to return value: `{ status: "idle" | "loading" | "downloading" | "ready" | "error", progress: number, error?: string }`.

Listen for `LOAD_STATUS` messages from the STT worker and update state.

- [ ] **Step 2: Expose model download progress from `useLocalLLM.ts`**

Already partially done via `state.progress`. Ensure `state.status` maps cleanly.

- [ ] **Step 3: Add model management UI to SettingsPanel**

Add a "Models" tab showing:
- STT Model (Whisper): status bar, progress percentage, retry button
- LLM Model (LaMini): status bar, progress percentage, retry button
- Size estimate note: "Whisper tiny ~150MB", "LaMini ~250MB"

---

### Task 10: Update README

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Strip hype, write truth**

Replace misleading claims with accurate statements:

```markdown
## Feature Status

| Feature | Status | Notes |
|---|---|---|
| Speech-to-Text (Web Speech API) | ✅ Working | Requires internet, live mic only |
| Speech-to-Text (Whisper offline) | ✅ Working | Via Transformers.js, ~150MB model download |
| AI Responses (Gemini) | ✅ Working | Requires API key + internet, streaming supported |
| AI Responses (Local LLM) | ⚠️ Experimental | Via Transformers.js, ~250MB, slow first inference |
| Text-to-Speech | ✅ Working | Web Speech API, browser-native |
| PWA / Offline Caching | ✅ Working | Service worker with cache-first strategy |
| Dark/Light Theme | ✅ Working | Persisted preference |
| Voice Activity Detection | ✅ Working | Configurable silence threshold |
| Keyboard Shortcuts | ✅ Working | Space, Esc, Ctrl+Enter, T, M |
| Conversation History | ✅ Working | Stored in IndexedDB, searchable |
```

---

### Task 11: Final Verification

- [ ] `npm run lint` — zero errors
- [ ] `npm run type-check` — zero errors
- [ ] `npm run build` — successful
- [ ] Manual: voice recording → STT → AI response → TTS playback
- [ ] Manual: offline mode → falls to local LLM
- [ ] Manual: keyboard shortcuts all work
- [ ] Manual: theme toggle persists across reload
- [ ] Manual: conversation history saves and loads
