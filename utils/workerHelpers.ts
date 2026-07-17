import { STTWorkerMessage } from "@/types";

async function postWorkerMessage<T = any>(
  worker: Worker,
  message: STTWorkerMessage | { type: string; payload: any },
  timeout = 30000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const messageId = Math.random().toString(36).substring(2);
    const messageWithId = { ...message, id: messageId };
    const workerId = (worker as any).__workerId || "unknown";
    let settled = false;

    const cleanup = () => {
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
    };

    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      console.error(
        `Worker message timeout after ${timeout}ms - Type: ${message.type}, ID: ${messageId}, Worker: ${workerId}`,
      );
      reject(
        new Error(
          `Worker message timeout after ${timeout}ms - Type: ${message.type}`,
        ),
      );
    }, timeout);

    const handleMessage = (event: MessageEvent) => {
      const response = event.data;
      if (!response || response.id !== messageId) return;
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      cleanup();

      if (response.type === "ERROR") {
        console.error(`Worker error response:`, response.payload);
        reject(new Error(response.payload?.error || "Worker error"));
      } else {
        resolve(response.payload);
      }
    };

    const handleError = (event: Event) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      cleanup();
      const error = event as ErrorEvent;
      console.error(`Worker error during message handling:`, error);
      reject(new Error(`Worker error: ${error.message}`));
    };

    // Use addEventListener so we don't clobber existing onmessage/onerror handlers
    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);

    try {
      worker.postMessage(messageWithId);
    } catch (error) {
      if (!settled) {
        settled = true;
        clearTimeout(timeoutId);
        cleanup();
        console.error(`Failed to post message to worker:`, error);
        reject(new Error(`Failed to post message to worker: ${error}`));
      }
    }
  });
}

/**
 * Initialize STT worker with model
 */
export async function initializeSTTWorker(
  worker: Worker,
  modelPath: string,
): Promise<void> {
  const message: STTWorkerMessage = {
    type: "INITIALIZE",
    payload: { modelPath },
  };

  try {
    await postWorkerMessage(worker, message, 60000);
    // Debug: STT worker initialized successfully
  } catch (error) {
    // If initialization fails, log but don't break the app
    console.warn(
      "STT worker initialization timed out - this is expected in development. The voice assistant will use Web Speech API instead:",
      error,
    );

    // Re-throw with a more user-friendly message
    throw new Error(
      "STT worker initialization timed out - using Web Speech API fallback",
    );
  }
}

/**
 * Create worker with error handling and cache-busting
 */
export function createWorkerWithFallback(
  workerPath: string,
  fallbackFunction?: () => void,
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

    // Use addEventListener (not property assignment) so we don't clobber
    // listeners set by postWorkerMessage
    worker.addEventListener("message", (event) => {
      // Debug: Worker message received
    });

    worker.addEventListener("error", (error) => {
      console.error(`Worker ${workerId} load/runtime error:`, {
        message: (error as ErrorEvent).message,
        filename: (error as ErrorEvent).filename,
        lineno: (error as ErrorEvent).lineno,
        colno: (error as ErrorEvent).colno,
      });
      if (fallbackFunction) {
        fallbackFunction();
      }
    });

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
 * Get worker capabilities
 */
export function getWorkerCapabilities(): {
  webWorkers: boolean;
  sharedArrayBuffer: boolean;
  webAssembly: boolean;
  audioWorklet: boolean;
} {
  return {
    webWorkers: typeof Worker !== "undefined",
    sharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
    webAssembly: typeof WebAssembly !== "undefined",
    audioWorklet: typeof AudioWorklet !== "undefined",
  };
}
