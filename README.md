# Voice Assistant — Offline-First AI Voice Interface

[![Next.js](https://img.shields.io/badge/Next.js-16.2.10-black?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)

A real-time voice assistant with speech-to-text, AI chat, and text-to-speech — designed for offline-first operation and privacy.

## Feature Status

| Feature | Status | Notes |
|---|---|---|
| Speech-to-Text (Whisper offline) | ✅ Working | Via Transformers.js, ~150MB model download, fully on-device |
| Speech-to-Text (Web Speech API fallback) | ❌ Removed | Web Speech API requires Google servers — incompatible with offline-first |
| AI Responses (Gemini) | ✅ Working | Requires API key + internet, streaming supported |
| AI Responses (Local LLM) | ⚠️ Experimental | Via Transformers.js, ~250MB, slow first inference. Falls back from Gemini when offline or unavailable. |
| Text-to-Speech | ✅ Working | Web Speech API, browser-native |
| PWA / Offline Caching | ✅ Working | Service worker with cache-first strategy |
| Voice Activity Detection | ✅ Working | Configurable silence threshold |
| Keyboard Shortcuts | ✅ Working | Space (focus mic), Esc (stop/cancel), Ctrl+Enter (send), Ctrl+K (focus input), M (toggle mute) |
| Conversation History | ✅ Working | Stored in localStorage, auto-saves last 50 messages |

## Features

- Real-time voice recording with VAD auto-stop and waveform visualization
- Speech-to-text via offline Whisper (Transformers.js) — fully on-device
- AI responses via Gemini streaming SSE with local LLM fallback
- Text-to-speech with streaming playback via Web Speech API
- Keyboard shortcuts (Ctrl+Enter, Escape, Ctrl+K, Space, M)
- Dark/cyber-themed UI
- Offline mode with request queuing
- Conversation history with localStorage persistence
- Performance metrics panel
- Accessibility-first design

## Getting Started

```
1. npm install
2. Copy .env.example to .env and add your Gemini API key
3. npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Tech Stack

Next.js, TypeScript, Tailwind CSS, Transformers.js, Web Speech API

## Architecture

The app follows a three-tier pipeline:

**STT** (Whisper via Transformers.js — fully on-device) → **AI** (Gemini SSE / local LLM fallback) → **TTS** (streaming speech synthesis)

Input is transcribed, sent to an AI model for response generation, and the response is spoken back to the user — all with offline fallback at every stage.

## Deployment

### Vercel (Recommended)

This project is optimized for Vercel deployment. Auto-deploy is enabled — pushing to the connected Git branch triggers a production build.

**Required environment variable (set in Vercel dashboard):**

| Variable | Value | Notes |
|---|---|---|
| `GEMINI_API_KEY` | Your Google Gemini API key | Get one at https://aistudio.google.com/app/apikey |

Optional variables (all have safe defaults):
| Variable | Default | Notes |
|---|---|---|
| `NEXT_PUBLIC_APP_NAME` | `Voice Assistant` | Display name |
| `NEXT_PUBLIC_MAX_RECORDING_DURATION` | `300000` | 5 minutes in ms |
| `NEXT_PUBLIC_AUDIO_SAMPLE_RATE` | `16000` | 16 kHz for Whisper |

The `vercel.json` at project root explicitly configures the Next.js framework. If removed, Vercel auto-detects it automatically.

### API security

`/api/chat`, `/api/chat-stream` and `/api/health` share one set of rules (`lib/api/`) and one JSON error envelope (`error`, `message`, numeric `code`, string `errorCode`, `requestId`).

| Variable | Default | Notes |
|---|---|---|
| `RATE_LIMIT_WINDOW_MS` | `60000` | Sliding window per client |
| `RATE_LIMIT_MAX_REQUESTS` | `20` | Requests per window, shared by both chat endpoints |
| `RATE_LIMIT_MAX_CONCURRENT` | `4` | In-flight requests per client |
| `RATE_LIMIT_DAILY_MAX` | `500` | Daily ceiling per client |
| `TRUST_PROXY` | off | Set to `1` when the platform owns `x-forwarded-for` (Vercel, Fly, ...) |
| `TRUSTED_PROXY_IPS` | empty | Comma-separated proxy IPs/CIDRs for a self-hosted reverse proxy |
| `APP_ORIGIN` | derived from `Host` | Pins the expected origin when a proxy rewrites `Host` |
| `API_ALLOW_NON_BROWSER` | off in production | Allow requests with no `Origin` and no `Sec-Fetch-*` |

Rate-limit counters live in the memory of one serverless instance, so the effective ceiling is the configured number multiplied by the number of warm instances; on Vercel that is not a hard global limit. Behind a proxy, forwarding headers are ignored unless the proxy is trusted (above), because they are otherwise client-controlled.

Browser requests must be same-origin: a cross-site `Sec-Fetch-Site`, a mismatched `Origin`, or a browser request with no `Origin` is rejected with `403 FORBIDDEN_ORIGIN`. **The same-origin check is not authentication** — any non-browser client can send its own `Origin`. Before exposing this deployment publicly, put real authentication in front of the chat routes; only then set `API_ALLOW_NON_BROWSER=1` for scripted clients.

Upstream Gemini calls are bounded: `GEMINI_TIMEOUT_MS` (default `30000`) for `/api/chat`, `GEMINI_STREAM_IDLE_TIMEOUT_MS` (default `20000`) between streamed frames and `GEMINI_STREAM_MAX_MS` (default `120000`) for a whole stream. A client disconnect aborts the upstream fetch and cancels the response body; a timeout returns `504 UPSTREAM_TIMEOUT`. Neither is retried automatically, in the server or in the browser.

Stream time budgets are ordered so that exactly one side ever decides the outcome, and they live in one place, `utils/streamTimings.ts`:

| Budget | Default | Set by |
| --- | --- | --- |
| Heartbeat comment (`: ping`) after write silence | 15 s | `STREAM_HEARTBEAT_MS` |
| Server gives up on upstream silence | 20 s | `GEMINI_STREAM_IDLE_TIMEOUT_MS` |
| Client gives up when no bytes arrive | 30 s | `STREAM_TIMINGS.clientIdleMs` |
| Server hard stop for one answer | 120 s | `GEMINI_STREAM_MAX_MS` |
| Client absolute ceiling | 130 s | `STREAM_TIMINGS.clientOverallMs` |

The heartbeat is an SSE comment, so it resets the client's idle timer without ever being rendered as answer text. The server therefore ends a stalled stream with an `error` frame before the client's backstop fires, and a long but healthy answer is not cut off. Raising the two `GEMINI_*` variables in the environment means raising the client values too.

`/api/chat-stream` declares `maxDuration: 130`, above the 120 s server cap so the route always closes with a frame rather than being killed mid-stream. That value is a **platform hint, not a local limit**: it only takes effect where the host honours it (Vercel does, and a plan must allow the duration; some hosts cap lower and ignore it). A local `next build` says nothing about the deployed limit — check the host's function timeout before relying on answers longer than its default.

Quota accounting: every request that reaches a route is charged one window hit, one daily unit and one in-flight slot, before the body is read. Denied requests are not charged. A request rejected before any upstream call (malformed body, failed validation, missing key) gets its daily unit back but keeps its window hit, so client bugs do not drain an allowance while malformed floods stay rate-limited. Requests that reached Gemini keep their daily charge even if the client then aborts. Both chat endpoints and the `/api/health?test=gemini` probe share one bucket per client.

### Vendored Transformers.js

`public/vendor/transformers.min.js` (897,938 bytes, SHA-256 `bcf7cf304e51f470ed59409622b9d6ffbad80dfcf5baf6a40c919e4b9c4ff812`) is a webpack bundle of **`@xenova/transformers` 2.17.2** (last published 2024-05-29) with its pinned **`onnxruntime-web` 1.14.0** and `onnxruntime-common`, built with an empty source map. It is loaded by `public/workers/stt-worker.js` and `public/workers/llm-worker.js`, and precached by `public/sw.js`.

Its runtime defaults, visible in the bundle, are `allowRemoteModels: true` and `remoteHost: "https://huggingface.co/"`. Both workers override them: `public/workers/llm-worker.js` and `public/workers/stt-worker.js` set `allowLocalModels: true`, `allowRemoteModels: false`, `useBrowserCache: false` and `localModelPath: "/models/"`, so weights are read only from this origin and are never fetched from Hugging Face at runtime. `connect-src` no longer lists the Hugging Face hosts for that reason.

Remaining risk, stated honestly: the npm/GitHub advisory database reports **no advisory** for `@xenova/transformers@2.17.2` or `onnxruntime-web@1.14.0`, and `npm audit` cannot see this file at all because it is not in `node_modules` and no dependency points to it. No advisories does not mean safe: it is an unmaintained, four-year-old ONNX runtime parsing remote model files, with no integrity pinning, running in a same-origin worker. Nothing secret is reachable from that worker (the Gemini key is server-side only), and transcripts never leave the browser, which bounds the impact.

Mitigation in place: the artifact is pinned by the SHA-256 above (verify after any change), served only from this origin, and its outbound hosts are restricted by CSP. **Separate remediation task (not P1):** rebuild on `@huggingface/transformers` v3 and a current `onnxruntime-web`, set `allowRemoteModels: false` with the weights shipped in `public/models`, verify Whisper base and the LaMini model still run, then delete this bundle. Until then, do not describe the vendored runtime as audited.

### Local models (speech and text)

Both models are installed from this machine into `public/models/` by an explicit
command. Nothing downloads a model at application startup, and neither worker
falls back to the network: a model that is not installed fails with a message
that says how to install it.

```bash
# Speech to text — Whisper Tiny English, ~41 MB (7 files)
npm run models:fetch:stt          # = node scripts/models-fetch.mjs --tier stt-lite
npm run models:verify:stt         # offline: size + SHA-256 for all 7 files

# Text generation — flan-t5-small, ~93 MB (6 files, unchanged)
npm run models:fetch
npm run models:verify
```

- **The first install needs internet.** `models:fetch` streams each file to
  `<file>.part` and renames it only after its size and SHA-256 match
  `models/manifest.json`; a failed or interrupted download leaves the previous
  file in place and no `.part` behind. `--force` repairs an existing install.
- **After that, inference is local.** The service worker caches the files it
  serves in a cache keyed by the pinned model revision
  (`voice-assistant-stt-models-79fb389f` for speech,
  `voice-assistant-models-311454e8` for text). The two caches are independent:
  installing, re-keying or removing one model never deletes the other, and the
  worker detects an installed, cached model while offline.
- **Weights stay out of Git.** `.gitignore` excludes everything under
  `public/models/`; only `models/manifest.json` is tracked.
- `npm run models:verify` exits non-zero when a file is missing or its bytes
  differ from the manifest, which is how a damaged install is detected before
  the browser tries to load it.

#### Speech model provenance and licensing

| Field | Value |
|---|---|
| Model | `Xenova/whisper-tiny.en` (English-only checkpoint) |
| Revision | `79fb389fc764e7c395bd330e9531d9d32ada7049` (pinned, immutable) |
| Files | `config.json`, `generation_config.json`, `preprocessor_config.json`, `tokenizer.json`, `tokenizer_config.json`, `onnx/encoder_model_quantized.onnx`, `onnx/decoder_model_merged_quantized.onnx` |
| Size | 42,985,755 bytes |
| Quantization | int8 dynamic (`_quantized` ONNX), produced by the Xenova mirror |
| Upstream | `openai/whisper-tiny.en` at `87c7102498dcde7456f24cfd30239ca606ed9063` |
| License | Apache-2.0, as declared by both model cards |

The license claim is exactly that and no more. Both Hugging Face model cards
(`openai/whisper-tiny.en` and `Xenova/whisper-tiny.en`) carry `license:
apache-2.0`, and **neither repository ships a LICENSE file** — so the licence
evidence is the model-card metadata, which is why it is recorded in
`models/manifest.json` under `provenance` rather than quoted from a file.
The mirror performed the ONNX export and quantization; Apache-2.0 section 4 asks
that changed files carry a notice, and the manifest's `attribution` and
`conversionNote` fields state that change. No warranty or fitness claim is made
here, and this note is not legal advice.

This is the shipped default because the audit found it small enough
(~41 MB) and fast enough to run in the browser's WASM backend.

### Manual Build

```bash
npm run build
npm start
```

## Screenshots

![App Screenshot](app-screenshot.png)
![Conversation Screenshot](app-conversation.png)
