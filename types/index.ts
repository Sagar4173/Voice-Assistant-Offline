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

export interface TTSWorkerMessage extends WorkerMessage {
  type: "INITIALIZE" | "SYNTHESIZE" | "AUDIO_READY" | "ERROR";
  payload: {
    text?: string;
    modelPath?: string;
    audioBuffer?: ArrayBuffer;
    voiceSettings?: VoiceSettings;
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
  audioUrl?: string;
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
  stt: "idle" | "initializing" | "ready" | "error" | "fallback";
  tts: "idle" | "initializing" | "ready" | "error" | "fallback";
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
  openaiApiKey: string;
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
