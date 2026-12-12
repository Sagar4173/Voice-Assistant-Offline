// Performance metrics interface
export interface PerformanceMetrics {
  sttLatency: number;
  apiCallLatency: number;
  ttsLatency: number;
  totalLatency: number;
  timestamp: number;
}

// Audio processing types
export interface AudioChunk {
  data: Float32Array;
  timestamp: number;
  isLast: boolean;
}

export interface AudioConfig {
  sampleRate: number;
  channels: number;
  bitDepth: number;
}

// Worker message types
export interface WorkerMessage {
  type: string;
  payload: any;
  id?: string;
}

export interface STTWorkerMessage extends WorkerMessage {
  type: "INITIALIZE" | "PROCESS_AUDIO" | "FINALIZE" | "RESULT" | "ERROR";
  payload: {
    audioData?: Float32Array;
    modelPath?: string;
    config?: AudioConfig;
    text?: string;
    error?: string;
  };
}

// Voice settings for TTS
export interface VoiceSettings {
  speed: number;
  pitch: number;
  volume: number;
  voice: string;
}

// API response types
export interface ChatResponse {
  message: string;
  timestamp: number;
  id: string;
}

export interface APIError {
  error: string;
  code: number;
  message: string;
}

export interface StreamChunk {
  text?: string;
  done?: boolean;
  error?: string;
}

// Recording state
export interface RecordingState {
  isRecording: boolean;
  isPaused: boolean;
  duration: number;
  audioLevel: number;
}

// Conversation types
export interface ConversationMessage {
  id: string;
  type: "user" | "assistant";
  content: string;
  timestamp: number;
}

export interface Conversation {
  id: string;
  messages: ConversationMessage[];
  createdAt: number;
  updatedAt: number;
}

// Offline status
export interface OfflineStatus {
  isOnline: boolean;
  lastOnline: number;
  queuedRequests: number;
}

// Service Worker types
export interface CacheStrategy {
  cacheName: string;
  patterns: string[];
  strategy: "cacheFirst" | "networkFirst" | "staleWhileRevalidate";
}

// Worker initialization status
export interface WorkerStatus {
  stt: "idle" | "initializing" | "loading" | "ready" | "error" | "fallback";
}

export type LLMWorkerStatus =
  | "idle"
  | "initializing"
  | "loading"
  | "ready"
  | "error"
  | "not-installed"
  | "corrupt";

/** Error codes the LLM worker reports; `not-installed` and `corrupt` map from these. */
export type LocalLLMErrorCode =
  | "MODEL_NOT_INSTALLED"
  | "MODEL_CORRUPT"
  | "MODEL_LOAD_FAILED"
  | "MODEL_NOT_LOADED"
  | "MODEL_PROBE_FAILED";

export interface LLMWorkerMessage extends WorkerMessage {
  type: "INITIALIZE" | "GENERATE" | "GET_STATUS" | "RESULT" | "ERROR" | "LOAD_STATUS" | "INITIALIZED" | "WORKER_READY" | "STATUS";
  payload: {
    text?: string;
    history?: Array<{ role: string; content: string }>;
    model?: string;
    status?: string;
    progress?: number;
    loaded?: number;
    total?: number;
    error?: string;
    isLoaded?: boolean;
    isLoading?: boolean;
    tier?: string;
    code?: string;
  };
}

// Audio processing pipeline state
export interface PipelineState {
  stage:
    | "idle"
    | "recording"
    | "processing"
    | "synthesizing"
    | "playing"
    | "error";
  progress: number;
  error?: string;
}

// Environment configuration
export interface AppConfig {
  geminiApiKey: string;
  maxRecordingDuration: number;
  audioSampleRate: number;
  enablePerformanceLogging: boolean;
  cacheVersion: string;
}

// Utility types
export type AsyncResult<T> = Promise<
  { success: true; data: T } | { success: false; error: string }
>;

export type EventHandler<T = any> = (data: T) => void;

export interface Logger {
  info: (message: string, data?: any) => void;
  warn: (message: string, data?: any) => void;
  error: (message: string, error?: any) => void;
  debug: (message: string, data?: any) => void;
}
