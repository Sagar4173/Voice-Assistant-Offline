/**
 * User-facing speech-to-text messages.
 *
 * The recorder runs on either the local Whisper worker or the browser's Web
 * Speech fallback, and an empty transcript is not the same event as a failure.
 * These helpers keep the two apart without leaking engine internals or audio.
 */

import { formatRecordingSeconds } from "./recordingSession";

export type SttEngine = "whisper" | "web-speech";

interface SttFailure {
  message?: string;
  code?: string;
}

const WEB_SPEECH_NEEDS_NETWORK =
  "Web Speech needs its online service and could not reach it. Check your connection, or use the local Whisper model.";

const WEB_SPEECH_FAILURES: Array<[RegExp, string]> = [
  [
    /not-allowed|permission|denied/i,
    "Microphone access was blocked. Allow microphone permission and try again.",
  ],
  [/network/i, WEB_SPEECH_NEEDS_NETWORK],
  [
    /no[-\s]?speech/i,
    "Web Speech did not hear any speech. Try again, a little closer to the microphone.",
  ],
  [
    /audio-capture/i,
    "No microphone was found. Check that one is connected and try again.",
  ],
  [
    /not available|unavailable|not supported/i,
    "Web Speech is not available in this browser, and the local Whisper model is not loaded.",
  ],
  [
    /timeout/i,
    "Web Speech stopped listening before any speech was recognised. Try again.",
  ],
];

const WHISPER_STILL_LOADING =
  "The local Whisper model is still loading. Wait for it to finish, then try again.";

const WHISPER_FAILURES: Record<string, string> = {
  MODEL_NOT_READY: WHISPER_STILL_LOADING,
  MODEL_LOAD_FAILED:
    "The local Whisper model could not be loaded, so the recording was not transcribed.",
  MODEL_NOT_INSTALLED:
    "The local Whisper model is not installed. Run npm run models:fetch:stt (or install it from Settings), then try again.",
  MODEL_CORRUPT:
    "The local Whisper model files are damaged. Reinstall them with npm run models:fetch:stt, then try again.",
  MODEL_PROBE_FAILED:
    "The local Whisper model could not be checked. Check the connection to the app's own files, then try again.",
  TRANSCRIPTION_FAILED:
    "The local Whisper model could not transcribe that recording. Please try again.",
  STT_TIMEOUT:
    "The local Whisper model took too long on that recording. Please try again.",
};

/** Which engine handled (or failed to handle) the recording. */
export function sttEngineForStatus(status?: string): SttEngine {
  return status === "fallback" ? "web-speech" : "whisper";
}

/**
 * Why a capture held no signal at all: the track was muted, or the microphone
 * is delivering nothing. Neither is a transcription result, so neither may be
 * reported as "no speech recognised".
 */
export type SilentCaptureReason = "muted" | "silent";

const SILENT_CAPTURE: Record<SilentCaptureReason, string> = {
  muted:
    "The microphone was muted, so no audio reached the app. Unmute it (or choose another input device) and try again.",
  silent:
    "No audio reached the microphone. Check that the right microphone is selected and that it is not muted, then try again.",
};

/** Shown when the recording captured no audible signal at all. */
export function describeSilentCapture(
  reason: SilentCaptureReason = "silent",
): string {
  return SILENT_CAPTURE[reason] ?? SILENT_CAPTURE.silent;
}

/** Shown when a stop lands before the clip is long enough to transcribe. */
export function describeShortRecording(elapsedMs: number): string {
  return `That recording was too short (${formatRecordingSeconds(elapsedMs)}s) to transcribe. Hold the mic, speak, then stop — or type your message.`;
}

/** Shown when a transcription ran but recognised no words. */
export function describeEmptyTranscript(status?: string): string {  if (status === "fallback") {
    return "Web Speech did not recognise any speech. Please try again.";
  }
  if (status === "error") return WHISPER_FAILURES.MODEL_LOAD_FAILED;
  if (status === "idle" || status === "initializing" || status === "loading") {
    return WHISPER_STILL_LOADING;
  }
  return "The local Whisper model did not recognise any speech. Try again, a little closer to the microphone.";
}

/**
 * Shown when Whisper returned a caption instead of speech — `[Music]`,
 * `[BLANK_AUDIO]`, `[SPEAKING IN FOREIGN LANGUAGE]` and the like. It is a
 * transcription outcome, not a transcript, so it is never offered as a draft.
 */
export function describeUnrecognizedSpeech(status?: string): string {
  if (status === "fallback") {
    return "Web Speech did not return recognisable speech. Please try again.";
  }
  return "Speech could not be reliably recognised — the local Whisper model returned a non-speech caption (for example background music or a blank clip). Please try again, a little closer to the microphone, or type your message.";
}

/** Shown when transcription failed outright. Never includes raw engine output. */
export function describeSttFailure(
  failure: SttFailure | null | undefined,
  engine: SttEngine,
): string {
  const message = failure?.message ?? "";
  const code = failure?.code ?? "";

  if (engine === "whisper") {
    if (WHISPER_FAILURES[code]) return WHISPER_FAILURES[code];
    if (/MODEL_NOT_INSTALLED/.test(message)) return WHISPER_FAILURES.MODEL_NOT_INSTALLED;
    if (/MODEL_CORRUPT/.test(message)) return WHISPER_FAILURES.MODEL_CORRUPT;
    if (/MODEL_LOAD_FAILED/.test(message)) return WHISPER_FAILURES.MODEL_LOAD_FAILED;
    if (/MODEL_NOT_READY/.test(message)) return WHISPER_FAILURES.MODEL_NOT_READY;
    if (/timeout/i.test(message)) return WHISPER_FAILURES.STT_TIMEOUT;
    return WHISPER_FAILURES.TRANSCRIPTION_FAILED;
  }

  for (const [pattern, text] of WEB_SPEECH_FAILURES) {
    if (pattern.test(message)) return text;
  }
  return "Web Speech could not recognise speech. Please try again.";
}
