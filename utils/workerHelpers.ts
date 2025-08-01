import { WorkerMessage, STTWorkerMessage, TTSWorkerMessage } from "@/types";

/**
 * Helper to post messages to workers with promise-based responses
 */
export function postWorkerMessage<T = any>(
  worker: Worker,
  message: WorkerMessage,
  timeout = 30000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const messageId = Math.random().toString(36).substring(2);
    const messageWithId = { ...message, id: messageId };
    const workerId = (worker as any).__workerId || "unknown";

    // Debug: Worker message sending

    // Store the original message handlers to restore them later
    const originalOnMessage = worker.onmessage;
    const originalOnError = worker.onerror;

    const timeoutId = setTimeout(() => {
      // Restore original handlers
      worker.onmessage = originalOnMessage;
      worker.onerror = originalOnError;
      console.error(
        `Worker message timeout after ${timeout}ms - Type: ${message.type}, ID: ${messageId}, Worker: ${workerId}`
      );
      reject(
        new Error(
          `Worker message timeout after ${timeout}ms - Type: ${message.type}`
        )
      );
    }, timeout);

    const handleMessage = (event: MessageEvent) => {
      const response = event.data;
      // Debug: Worker response received

      if (response.id === messageId) {
        clearTimeout(timeoutId);
        // Restore original handlers
        worker.onmessage = originalOnMessage;
        worker.onerror = originalOnError;

        if (response.type === "ERROR") {
          console.error(`Worker error response:`, response.payload);
          reject(new Error(response.payload?.error || "Worker error"));
        } else if (
          response.type === "RESULT" ||
          response.type === "AUDIO_READY"
        ) {
          // Debug: Worker success
          resolve(response.payload);
        } else {
          // Debug: Worker other response
          resolve(response.payload);
        }
      }
    };

    const handleError = (error: ErrorEvent) => {
      clearTimeout(timeoutId);
      // Restore original handlers
      worker.onmessage = originalOnMessage;
      worker.onerror = originalOnError;
      console.error(`Worker error during message handling:`, error);
      reject(new Error(`Worker error: ${error.message}`));
    };

    // Set temporary handlers
    worker.onmessage = handleMessage;
    worker.onerror = handleError;

    try {
      worker.postMessage(messageWithId);
      // Debug: Message posted successfully
    } catch (error) {
      clearTimeout(timeoutId);
      worker.onmessage = originalOnMessage;
      worker.onerror = originalOnError;
      console.error(`Failed to post message to worker:`, error);
      reject(new Error(`Failed to post message to worker: ${error}`));
    }
  });
}

/**
 * Initialize STT worker with model
 */
export async function initializeSTTWorker(
  worker: Worker,
  modelPath: string
): Promise<void> {
  const message: STTWorkerMessage = {
    type: "INITIALIZE",
    payload: { modelPath },
  };

  try {
    await postWorkerMessage(worker, message, 2000); // 2 seconds timeout
    // Debug: STT worker initialized successfully
  } catch (error) {
    // If initialization fails, log but don't break the app
    console.warn(
      "STT worker initialization timed out - this is expected in development. The voice assistant will use Web Speech API instead:",
      error
    );

    // Re-throw with a more user-friendly message
    throw new Error(
      "STT worker initialization timed out - using Web Speech API fallback"
    );
  }
}

/**
 * Process audio with STT worker
 */
export async function processAudioWithSTT(
  worker: Worker,
  audioData: Float32Array
): Promise<string> {
  const message: STTWorkerMessage = {
    type: "PROCESS_AUDIO",
    payload: { audioData },
  };

  const result = await postWorkerMessage<{ text: string }>(worker, message);
  return result.text;
}

/**
 * Finalize STT processing
 */
export async function finalizeSTT(worker: Worker): Promise<string> {
  const message: STTWorkerMessage = {
    type: "FINALIZE",
    payload: {},
  };

  const result = await postWorkerMessage<{ text: string }>(worker, message);
  return result.text;
}

/**
 * Initialize TTS worker with model
 */
export async function initializeTTSWorker(
  worker: Worker,
  modelPath: string
): Promise<void> {
  const message: TTSWorkerMessage = {
    type: "INITIALIZE",
    payload: { modelPath },
  };

  await postWorkerMessage(worker, message, 5000); // Reduce timeout to 5 seconds
}

/**
 * Synthesize speech with TTS worker
 */
export async function synthesizeSpeech(
  worker: Worker,
  text: string,
  voiceSettings?: any
): Promise<ArrayBuffer> {
  const message: TTSWorkerMessage = {
    type: "SYNTHESIZE",
    payload: { text, voiceSettings },
  };

  const result = await postWorkerMessage<{ audioBuffer: ArrayBuffer }>(
    worker,
    message
  );
  return result.audioBuffer;
}

/**
 * Create worker with error handling and cache-busting
 */
export function createWorkerWithFallback(
  workerPath: string,
  fallbackFunction?: () => void
): Worker | null {
  try {
    // Debug: Creating worker from path

    // Add cache-busting parameter in development
    const isDev = process.env.NODE_ENV === "development";
    const cacheBustedPath = isDev
      ? `${workerPath}?t=${Date.now()}&v=2025-08-01-fix-v3`
      : workerPath;

    const worker = new Worker(cacheBustedPath);
    const workerId = Math.random().toString(36).substring(2);

    // Add immediate message handler to catch worker ready signals
    worker.addEventListener("message", (event) => {
      // Debug: Worker message received
    });

    worker.onerror = (error) => {
      console.error(`Worker ${workerId} error: ${error.message}`, error);
      console.error(`Error details:`, {
        filename: error.filename,
        lineno: error.lineno,
        colno: error.colno,
        error: error.error,
      });
      if (fallbackFunction) {
        fallbackFunction();
      }
    };

    worker.onmessageerror = (error) => {
      console.error(`Worker ${workerId} message error:`, error);
    };

    // Add debugging for worker lifecycle
    // Debug: Worker created successfully

    // Store worker ID for debugging
    (worker as any).__workerId = workerId;

    return worker;
  } catch (error) {
    console.error(`Failed to create worker: ${error}`);
    if (fallbackFunction) {
      fallbackFunction();
    }
    return null;
  }
}

/**
 * Terminate worker safely
 */
export function terminateWorker(worker: Worker | null): void {
  if (worker) {
    try {
      worker.terminate();
    } catch (error) {
      console.error("Error terminating worker:", error);
    }
  }
}

/**
 * Check if Web Workers are supported
 */
export function isWebWorkerSupported(): boolean {
  return typeof Worker !== "undefined";
}

/**
 * Check if SharedArrayBuffer is supported (needed for some WASM operations)
 */
export function isSharedArrayBufferSupported(): boolean {
  return typeof SharedArrayBuffer !== "undefined";
}

/**
 * Get worker capabilities
 */
export function getWorkerCapabilities(): {
  webWorkers: boolean;
  sharedArrayBuffer: boolean;
  webAssembly: boolean;
  audioWorklet: boolean;
} {
  return {
    webWorkers: isWebWorkerSupported(),
    sharedArrayBuffer: isSharedArrayBufferSupported(),
    webAssembly: typeof WebAssembly !== "undefined",
    audioWorklet: typeof AudioWorklet !== "undefined",
  };
}

/**
 * Load WASM module in worker context
 */
export async function loadWasmInWorker(
  worker: Worker,
  wasmPath: string
): Promise<void> {
  const message = {
    type: "LOAD_WASM",
    payload: { wasmPath },
  };

  await postWorkerMessage(worker, message);
}

/**
 * Transfer array buffer to worker (for better performance)
 */
export function transferArrayBuffer(
  worker: Worker,
  buffer: ArrayBuffer,
  messageType: string,
  additionalPayload: any = {}
): void {
  const message = {
    type: messageType,
    payload: {
      ...additionalPayload,
      buffer,
    },
  };

  // Transfer the buffer instead of copying it
  worker.postMessage(message, [buffer]);
}

/**
 * Batch process multiple audio chunks
 */
export async function batchProcessAudio(
  worker: Worker,
  audioChunks: Float32Array[],
  onProgress?: (progress: number) => void
): Promise<string[]> {
  const results: string[] = [];

  for (let i = 0; i < audioChunks.length; i++) {
    try {
      const result = await processAudioWithSTT(worker, audioChunks[i]);
      results.push(result);

      if (onProgress) {
        onProgress((i + 1) / audioChunks.length);
      }
    } catch (error) {
      console.error(`Error processing chunk ${i}:`, error);
      results.push(""); // Empty result for failed chunks
    }
  }

  return results;
}

/**
 * Worker pool manager for handling multiple workers
 */
export class WorkerPool {
  private workers: Worker[] = [];
  private availableWorkers: Worker[] = [];
  private busyWorkers: Set<Worker> = new Set();

  constructor(
    private workerPath: string,
    private poolSize: number = navigator.hardwareConcurrency || 4
  ) {}

  async initialize(): Promise<void> {
    for (let i = 0; i < this.poolSize; i++) {
      const worker = createWorkerWithFallback(this.workerPath);
      if (worker) {
        this.workers.push(worker);
        this.availableWorkers.push(worker);
      }
    }
  }

  async getWorker(): Promise<Worker | null> {
    if (this.availableWorkers.length > 0) {
      const worker = this.availableWorkers.pop()!;
      this.busyWorkers.add(worker);
      return worker;
    }

    // Wait for a worker to become available
    return new Promise((resolve) => {
      const checkForWorker = () => {
        if (this.availableWorkers.length > 0) {
          const worker = this.availableWorkers.pop()!;
          this.busyWorkers.add(worker);
          resolve(worker);
        } else {
          setTimeout(checkForWorker, 10);
        }
      };
      checkForWorker();
    });
  }

  releaseWorker(worker: Worker): void {
    if (this.busyWorkers.has(worker)) {
      this.busyWorkers.delete(worker);
      this.availableWorkers.push(worker);
    }
  }

  terminate(): void {
    this.workers.forEach(terminateWorker);
    this.workers = [];
    this.availableWorkers = [];
    this.busyWorkers.clear();
  }
}
