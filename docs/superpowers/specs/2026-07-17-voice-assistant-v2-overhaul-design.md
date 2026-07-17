# Voice Assistant v2 — Production Overhaul

## Objective

Fix the gap between README claims and actual functionality. Deliver a production-quality offline-first voice assistant where every feature works reliably, the UX is polished, and the codebase is secure.

---

## Scope

### 1. Fix Broken Core Components

#### STT Worker (`public/workers/stt-worker.js`)
- Remove immediate-fallback stub that always returns empty strings
- Load `Xenova/whisper-tiny.en` via Transformers.js using the bundled vendor file
- Proper audio chunk processing with resampling to 16kHz mono
- Graceful fallback: local Whisper → Web Speech API → text input
- Return real transcriptions, not empty strings

#### LLM Worker (`public/workers/llm-worker.js`)
- Verified to work with Transformers.js from vendor file
- Proper progress reporting for model download
- Cache model after first download via IndexedDB
- Default to `Xenova/LaMini-Flan-T5-248M`, fallback to `Xenova/t5-small`

#### TTS Worker (`public/workers/tts-worker.js`)
- Remove the dead stub (TTS cannot run in workers)
- TTS handled entirely in main thread via `utils/ttsEngine.ts` (already works)

#### Model Files (`public/models/*`)
- Remove placeholder text files
- Whisper model loaded via Transformers.js from HuggingFace (no binary needed in repo)

#### Security
- Remove committed API key from `.env`
- Add `.env` to `.gitignore` (ensure it's already there)
- Scan for any other secrets in git history

---

### 2. Premium UX Enhancements

#### Streaming AI Responses
- Server-Sent Events (SSE) from Gemini API for token-by-token streaming
- Typewriter effect in message UI
- Real-time TTS playback as tokens arrive (not waiting for full response)

#### Voice Activity Detection (VAD)
- Auto-stop recording when user stops speaking (500ms silence threshold)
- Use Web Audio API analyser node for real-time audio level detection
- Configurable sensitivity in settings

#### Audio Waveform Visualization
- Real-time waveform during recording using Canvas API
- Color gradient matching theme (accent color)
- Smooth animation at 60fps

#### Keyboard Shortcuts
- `Space` (when not in text input) — toggle recording
- `Esc` — cancel recording
- `Ctrl+Enter` or `Enter` — send text message
- `Ctrl+K` — focus search/history
- `T` — toggle theme (dark/light)
- `M` — toggle microphone mute

#### Theme System
- Dark mode + light mode
- Persisted in localStorage + system preference detection
- Smooth CSS transitions on toggle
- Uses existing CSS variables in `globals.css`

#### Model Download UX
- Settings panel shows model download progress
- Download state: `not-downloaded` → `downloading (X%)` → `ready` → `error`
- Retry button on failure
- Storage space estimate before download

---

### 3. Production Polish

#### State Handling
Every component handles: loading, empty, error, offline, success.

#### Conversation History
- Local storage with IndexedDB (not localStorage — handles larger data)
- Search across past conversations
- Delete individual conversations or clear all

#### README Update
- Accurate description of what works (online + offline)
- Clear prerequisites (Gemini API key required for AI)
- Truthful about browser ML limitations

#### Performance
- STT worker lazy-loaded only when needed
- LLM worker initialized on demand
- Service worker caching for workers + vendor files

---

### 4. Out of Scope

- Multi-language support
- Custom wake word detection
- Third-party LLM provider switching (OpenAI, Claude, etc.)
- Mobile native wrappers
- Real user authentication/multi-tenant

---

## Architecture

### Data Flow (Updated)

```
Voice Input
  ├── Web Speech API (online, primary)
  └── Whisper Transformers.js (offline, fallback)
        └── Audio → 16kHz resample → whisper-tiny → text

Text Input (keyboard)

Both paths → Gemini API (online, primary)
              ├── Streaming SSE → typewriter UI → TTS playback
              └── Full response → save to history

              → Local LLM (offline, fallback)
                └── LaMini-Flan-T5 → text response → TTS playback

              → Offline Queue (no network, no model)
                └── Queue message → notify user → retry on reconnect

All results → IndexedDB conversation history
```

### Component Tree (no change — existing structure is correct)

### Worker Changes

| Worker | Action | Notes |
|---|---|---|
| `stt-worker.js` | Rewrite | Real Whisper loading, remove stub fallback |
| `llm-worker.js` | Fix | Verify Transformers.js import, add caching |
| `tts-worker.js` | Delete | Dead code, TTS on main thread only |

---

## Risks

| Risk | Mitigation |
|---|---|
| Transformers.js import fails in worker | Vendor bundle tested; CDN fallback present |
| Whisper model too large / slow | Use `tiny.en` (151MB); quantized; show download progress |
| Local LLM response too slow | 2-5s first inference; show spinner + ETA; user can disable |
| SSE streaming adds latency | Stream tokens as they arrive; progressive UI |
| VAD cuts off speech | Configurable silence threshold; manual mode remains |
| Old browser lacks features | Graceful degradation to text-only; feature detection UI |

---

## Verification

- `npm run lint` — no errors
- `npm run type-check` — no errors
- `npm run build` — successful production build
- Manual test: voice input → STT → Gemini → streaming TTS → history
- Manual test: airplane mode → offline STT → local LLM → offline queue
- Manual test: all keyboard shortcuts
- Manual test: theme toggle persistence
