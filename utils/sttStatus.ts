/**
 * What the speech and model indicators may honestly claim.
 *
 * Three separate facts get conflated by badges that say "Online" and "Offline
 * Ready": network reachability, the local Whisper worker's load state, and
 * whether the models needed for offline use are actually loaded. This module
 * keeps them apart so each badge reports its own fact.
 */
import { STT_MODEL_ID } from "./sttModel";

/** The worker's default LLM; the running state's `model` wins when present. */
export const DEFAULT_LLM_MODEL_ID = "Xenova/flan-t5-small";

export type SpeechEngineId = "whisper" | "browser-speech" | "none";
export type SpeechEngineState =
  | "idle"
  | "loading"
  | "ready"
  | "error"
  | "fallback";

export interface SpeechEngineStatus {
  engine: SpeechEngineId;
  /** "Local Whisper", "Browser Speech Recognition" or "Unavailable". */
  engineLabel: string;
  state: SpeechEngineState;
  /** Human label for the state, e.g. "Ready", "Loading model". */
  stateLabel: string;
  /** True only when transcription can succeed right now. */
  ready: boolean;
  /** Model the local engine is configured with (omitted for Web Speech). */
  modelId?: string;
  /** One sentence explaining the current state, for a tooltip. */
  detail: string;
}

export interface SpeechEngineInput {
  sttStatus?: string | null;
  webSpeechEnabled?: boolean;
  webSpeechSupported?: boolean;
  online?: boolean;
  modelId?: string;
}

function stateLabelFor(state: SpeechEngineState): string {
  switch (state) {
    case "ready":
      return "Ready";
    case "loading":
      return "Loading";
    case "error":
      return "Error";
    case "fallback":
      return "Fallback";
    default:
      return "Not started";
  }
}

/**
 * The engine that will handle the next capture. The worker status is the
 * source of truth: "fallback" means Web Speech is live (it is only entered when
 * the policy allowed it), "error" means neither local nor fallback is usable.
 */
export function describeSpeechEngine({
  sttStatus,
  webSpeechEnabled = false,
  webSpeechSupported = false,
  online = true,
  modelId = STT_MODEL_ID,
}: SpeechEngineInput): SpeechEngineStatus {
  const status = sttStatus ?? "idle";

  if (status === "ready") {
    return {
      engine: "whisper",
      engineLabel: "Local Whisper",
      state: "ready",
      stateLabel: stateLabelFor("ready"),
      ready: true,
      modelId,
      detail: `${modelId} is loaded on this device. No audio leaves it.`,
    };
  }

  if (status === "fallback") {
    return {
      engine: "browser-speech",
      engineLabel: "Browser Speech Recognition",
      state: webSpeechEnabled && webSpeechSupported ? "fallback" : "error",
      stateLabel: webSpeechEnabled && webSpeechSupported ? "Fallback" : "Unavailable",
      ready: webSpeechEnabled && webSpeechSupported && online,
      detail:
        webSpeechEnabled && webSpeechSupported
          ? "Local Whisper is unavailable, so the browser's speech service is handling this capture. It sends audio off the device."
          : "Local Whisper is unavailable and the browser fallback is not enabled.",
    };
  }

  if (status === "error") {
    return {
      engine: "none",
      engineLabel: "Unavailable",
      state: "error",
      stateLabel: "Error",
      ready: false,
      modelId,
      detail: webSpeechEnabled
        ? "The local Whisper model failed to load. Install or retry it from Settings."
        : "The local Whisper model failed to load. Install or retry it from Settings, then try again.",
    };
  }

  if (status === "initializing" || status === "loading" || status === "downloading") {
    return {
      engine: "whisper",
      engineLabel: "Local Whisper",
      state: "loading",
      stateLabel: "Loading",
      ready: false,
      modelId,
      detail: `Loading ${modelId} from local storage.`,
    };
  }

  return {
    engine: webSpeechEnabled && webSpeechSupported && online ? "browser-speech" : "whisper",
    engineLabel:
      webSpeechEnabled && webSpeechSupported && online
        ? "Browser Speech Recognition"
        : "Local Whisper",
    state: "idle",
    stateLabel: "Not started",
    ready: false,
    modelId,
    detail:
      webSpeechEnabled && webSpeechSupported && online
        ? "The browser's speech service will handle the next capture; local Whisper has not started."
        : `The local Whisper model (${modelId}) has not been loaded yet.`,
  };
}

/** Tone of a status dot; the component maps it to its own colour token. */
export type StatusTone = "ready" | "busy" | "error" | "idle";

export interface SpeechEngineRow {
  tone: StatusTone;
  /** Engine and readiness only, e.g. "Local Whisper — Ready". */
  label: string;
  /** Model identity, kept separate from readiness. Empty for Web Speech. */
  model: string;
  detail: string;
}

/**
 * One source of truth for the Settings status dot and its text, so the two can
 * never disagree. The model id travels in its own field: which model is
 * configured is a separate fact from whether it has loaded.
 */
export function describeSpeechEngineRow(
  status: SpeechEngineStatus,
  options: { progress?: number } = {},
): SpeechEngineRow {
  const tone: StatusTone =
    status.state === "ready"
      ? "ready"
      : status.state === "loading"
        ? "busy"
        : status.state === "fallback"
          ? "busy"
          : status.state === "error"
            ? "error"
            : "idle";

  const progress = Math.round(
    Math.min(1, Math.max(0, Number.isFinite(options.progress) ? (options.progress as number) : 0)) * 100,
  );
  const stateText =
    status.state === "loading" && progress > 0
      ? `${status.stateLabel} (${progress}%)`
      : status.stateLabel;

  return {
    tone,
    label: `${status.engineLabel} — ${stateText}`,
    model: status.engine === "whisper" && status.modelId ? status.modelId : "",
    detail: status.detail,
  };
}

export interface OfflineReadinessInput {
  /** Worker-level STT status ("ready" only when Whisper is loaded locally). */
  sttStatus?: string | null;
  /** The local LLM's state status. */
  llmStatus?: string | null;
}

export interface OfflineReadiness {
  ready: boolean;
  label: string;
  detail: string;
}

/**
 * "Offline Ready" may only be shown when both local models are loaded: the
 * Whisper worker and the local LLM. A Web Speech fallback is never offline-ready.
 */
export function describeOfflineReadiness({
  sttStatus,
  llmStatus,
}: OfflineReadinessInput): OfflineReadiness {
  const sttReady = sttStatus === "ready";
  const llmReady = llmStatus === "ready";

  if (sttReady && llmReady) {
    return {
      ready: true,
      label: "Offline Ready",
      detail: "Both local models are loaded. Voice and chat work without a network.",
    };
  }

  const missing = [!sttReady ? "speech model" : null, !llmReady ? "language model" : null]
    .filter(Boolean)
    .join(" and ");

  return {
    ready: false,
    label: "Offline setup incomplete",
    detail: `Load the ${missing} in Settings to use this app offline.`,
  };
}

/** Network badge text: connectivity, never to be read as local-model readiness. */
export function describeNetwork(isOnline: boolean): { label: string; detail: string } {
  return isOnline
    ? { label: "Network: online", detail: "Connected. Local speech still runs on this device." }
    : { label: "Network: offline", detail: "No connection. Offline mode is active." };
}

export interface SttModelLabel {
  /** Short display name derived from the configured model id. */
  shortName: string;
  fullId: string;
  detail: string;
}

/** The STT model label is derived from the configured id, never hardcoded. */
export function describeSttModelLabel(modelId: string = STT_MODEL_ID): SttModelLabel {
  const shortName = modelId.split("/").pop() ?? modelId;
  const englishOnly = shortName.endsWith(".en");
  return {
    shortName,
    fullId: modelId,
    detail: englishOnly
      ? `${modelId} — English only, quantised (int8), runs on this device.`
      : `${modelId} — quantised (int8), runs on this device.`,
  };
}

export interface LlmModelLabel {
  shortName: string;
  fullId: string;
  detail: string;
}

/** Derived from the loaded model when the worker reports one. */
export function describeLlmModelLabel(modelId?: string | null): LlmModelLabel {
  const fullId = modelId && modelId.trim() ? modelId.trim() : DEFAULT_LLM_MODEL_ID;
  const shortName = fullId.split("/").pop() ?? fullId;
  return {
    shortName,
    fullId,
    detail: `${fullId} — quantised, runs on this device.`,
  };
}
