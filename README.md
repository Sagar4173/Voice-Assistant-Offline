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

### Manual Build

```bash
npm run build
npm start
```

## Screenshots

![App Screenshot](app-screenshot.png)
![Conversation Screenshot](app-conversation.png)
