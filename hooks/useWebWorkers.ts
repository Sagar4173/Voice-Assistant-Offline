import { useState, useEffect, useRef, useCallback } from "react";
import { WorkerStatus } from "@/types";
import {
  createWorkerWithFallback,
  initializeSTTWorker,
  terminateWorker,
  getWorkerCapabilities,
} from "@/utils/workerHelpers";

interface UseWebWorkersOptions {
  sttWorkerPath?: string;
  sttModelPath?: string;
  onError?: (error: Error) => void;
}

export function useWebWorkers({
  sttWorkerPath = "/workers/stt-worker.js",
  sttModelPath = "/models/whisper-base.wasm",
  onError,
}: UseWebWorkersOptions = {}) {
  const [status, setStatus] = useState<WorkerStatus>({
    stt: "idle",
  });

  const [capabilities, setCapabilities] = useState(getWorkerCapabilities());
  const [error, setError] = useState<string | null>(null);

  const sttWorkerRef = useRef<Worker | null>(null);
  const initializationPromiseRef = useRef<Promise<void> | null>(null);
  const statusRef = useRef(status);
  const initializedRef = useRef(false); // Track if we've already initialized

  // Update status ref when status changes
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Initialize workers (with guard to prevent re-initialization)
  const initializeWorkersOnce = useCallback(async () => {
    if (initializedRef.current) {
      return;
    }

    // Prevent multiple simultaneous initializations
    if (initializationPromiseRef.current) {
      return initializationPromiseRef.current;
    }

    initializedRef.current = true;
    console.log("useWebWorkers: Starting one-time initialization");

    if (!capabilities.webWorkers) {
      const error = new Error("Web Workers are not supported in this browser");
      setError(error.message);
      onError?.(error);
      return;
    }

    const initPromise = (async () => {
      try {
        setStatus({ stt: "initializing" });
        setError(null);

        // Clean up existing workers first
        if (sttWorkerRef.current) {
          terminateWorker(sttWorkerRef.current);
          sttWorkerRef.current = null;
        }

        console.log("Starting worker initialization...");

        // Initialize STT Worker
        const sttWorker = createWorkerWithFallback(sttWorkerPath, () => {
          setStatus((prev) => ({ ...prev, stt: "error" }));
        });

        if (sttWorker) {
          sttWorkerRef.current = sttWorker;

          try {
            await initializeSTTWorker(sttWorker, sttModelPath);
            setStatus((prev) => ({ ...prev, stt: "ready" }));
            console.log("STT worker initialized successfully");
          } catch (error) {
            console.warn(
              "STT worker initialization failed, continuing with Web Speech API fallback:",
              error,
            );
            setStatus((prev) => ({ ...prev, stt: "fallback" }));
          }
        } else {
          console.warn(
            "STT worker creation failed, using Web Speech API fallback",
          );
          setStatus((prev) => ({ ...prev, stt: "fallback" }));
        }

        console.log("Worker initialization completed");
      } catch (error) {
        const err = error as Error;
        console.error("Worker initialization error:", err);
        setError(err.message);
        setStatus({ stt: "error" });
        onError?.(err);
      } finally {
        initializationPromiseRef.current = null;
      }
    })();

    initializationPromiseRef.current = initPromise;
    return initPromise;
  }, [
    capabilities.webWorkers,
    sttWorkerPath,
    sttModelPath,
    onError,
  ]);

  // Initialize workers on mount - only once
  useEffect(() => {
    initializeWorkersOnce().catch(console.error);
  }, [initializeWorkersOnce]);

  // Listen for MODEL_LOADED from the STT worker — this fires when the
  // Whisper model finishes downloading/loading in the background
  // (which happens AFTER the init timeout, so status is "fallback").
  useEffect(() => {
    const worker = sttWorkerRef.current;
    if (!worker) return;

    const handleModelLoaded = (event: MessageEvent) => {
      if (event.data?.type === "MODEL_LOADED") {
        console.log(
          "useWebWorkers: STT model loaded in background, upgrading status to ready",
          event.data.payload,
        );
        setStatus((prev) => ({ ...prev, stt: "ready" }));
      }
    };

    worker.addEventListener("message", handleModelLoaded);
    return () => {
      worker.removeEventListener("message", handleModelLoaded);
    };
  }, [status.stt]); // Re-attach whenever stt status changes (worker may be created late)

  // Re-check capabilities if they change
  useEffect(() => {
    const newCapabilities = getWorkerCapabilities();
    setCapabilities(newCapabilities);
  }, []);

  // Process audio with STT worker (only when worker is actually responsive)
  const processAudio = useCallback(
    async (
      audioData: Float32Array,
      sampleRate: number = 16000,
    ): Promise<string> => {
      if (!sttWorkerRef.current) {
        throw new Error("STT worker is not available");
      }
      // Only send audio to the worker if it successfully initialized (status="ready").
      // When status is "fallback", the worker init already timed out — sending
      // PROCESS_AUDIO will just timeout again after 30s.
      if (status.stt !== "ready") {
        console.warn(
          "processAudio: STT worker not ready (status:",
          status.stt,
          "), skipping",
        );
        return "";
      }

      console.log("processAudio: Sending audio data to worker:", {
        type: typeof audioData,
        isArray: Array.isArray(audioData),
        length: audioData ? audioData.length : 0,
        constructor: audioData ? audioData.constructor.name : "null",
        firstFewSamples: audioData ? Array.from(audioData.slice(0, 5)) : "N/A",
      });

      return new Promise((resolve, reject) => {
        const worker = sttWorkerRef.current!;
        const messageId = Math.random().toString(36).substring(2);

        const handleMessage = (event: MessageEvent) => {
          const { type, payload, id } = event.data;

          console.log("processAudio: Received worker message:", {
            type,
            payload,
            id,
            messageId,
          });

          if (id === messageId) {
            worker.removeEventListener("message", handleMessage);

            if (type === "RESULT") {
              const text = payload.text || "";
              console.log("processAudio: Extracted text:", text);

              // Return whatever text the worker produced (may be empty)
              resolve(text);
            } else if (type === "ERROR") {
              reject(new Error(payload.error || "STT processing failed"));
            }
          }
        };

        worker.addEventListener("message", handleMessage);
        worker.postMessage({
          type: "PROCESS_AUDIO",
          payload: {
            audioData,
            config: { sampleRate },
          },
          id: messageId,
        });

        // Timeout after 30 seconds
        setTimeout(() => {
          worker.removeEventListener("message", handleMessage);
          reject(new Error("STT processing timeout"));
        }, 30000);
      });
    },
    [status.stt],
  );

  // Restart workers if they fail
  const restartWorkers = useCallback(async () => {
    // Terminate existing workers
    if (sttWorkerRef.current) {
      terminateWorker(sttWorkerRef.current);
      sttWorkerRef.current = null;
    }

    // Reset status and initialization flag
    setStatus({ stt: "idle" });
    setError(null);
    initializedRef.current = false;

    // Reinitialize using the same function
    initializationPromiseRef.current = null;
    await initializeWorkersOnce();
  }, [initializeWorkersOnce]);

  // Check if workers are ready (including fallback mode)
  const areWorkersReady = useCallback((): boolean => {
    return status.stt === "ready" || status.stt === "fallback";
  }, [status]);

  // Get worker status for debugging
  const getWorkerStatus = useCallback(() => {
    return {
      status,
      capabilities,
      error,
      sttWorkerExists: !!sttWorkerRef.current,
    };
  }, [status, capabilities, error]);

  // Cleanup workers on unmount
  useEffect(() => {
    return () => {
      if (sttWorkerRef.current) {
        terminateWorker(sttWorkerRef.current);
      }
    };
  }, []);

  return {
    // Status
    status,
    capabilities,
    error,
    areWorkersReady,

    // Actions
    initializeWorkers: initializeWorkersOnce,
    processAudio,
    restartWorkers,

    // Utilities
    getWorkerStatus,

    // Direct worker access (for advanced use cases)
    sttWorker: sttWorkerRef.current,
  };
}
