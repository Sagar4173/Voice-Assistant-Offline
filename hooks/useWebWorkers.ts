import { useState, useEffect, useRef, useCallback, useMemo } from "react";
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
  sttWorkerPath = "/workers/stt-worker.js?v=2",
  sttModelPath = "/models/whisper-base.wasm",
  onError,
}: UseWebWorkersOptions = {}) {
  const [status, setStatus] = useState<WorkerStatus>({
    stt: "idle",
  });

  const [capabilities, setCapabilities] = useState(getWorkerCapabilities());
  const [error, setError] = useState<string | null>(null);
  const [sttDownloadProgress, setSttDownloadProgress] = useState<number>(0);
  const [sttError, setSttError] = useState<string | undefined>();

  const sttModelStatus = useMemo(() => ({
    status: sttDownloadProgress > 0 && sttDownloadProgress < 1 ? "downloading" as const
      : status.stt === "idle" ? "idle" as const
      : status.stt === "initializing" ? "loading" as const
      : status.stt === "fallback" ? "loading" as const
      : status.stt === "ready" ? "ready" as const
      : "error" as const,
    progress: sttDownloadProgress,
    error: sttError,
  }), [status.stt, sttDownloadProgress, sttError]);

  const sttWorkerRef = useRef<Worker | null>(null);
  const initializationPromiseRef = useRef<Promise<void> | null>(null);
  const statusRef = useRef(status);
  const initializedRef = useRef(false);
  const processAudioCallbacksRef = useRef<Map<string, { resolve: (v: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>>(new Map());
  const processAudioSharedListenerRef = useRef<((event: MessageEvent) => void) | null>(null);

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
      if (event.data.type === "LOAD_STATUS") {
        setSttDownloadProgress(event.data.payload.progress || 0);
        if (event.data.payload.status === "ready") {
          setSttDownloadProgress(1);
        }
        if (event.data.payload.status === "error") {
          setSttError(event.data.payload.error);
        }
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

  const processAudio = useCallback(
    async (audioData: Float32Array, sampleRate: number = 16000): Promise<string> => {
      if (!sttWorkerRef.current) throw new Error("STT worker is not available");

      const worker = sttWorkerRef.current;
      const messageId = Math.random().toString(36).substring(2);

      if (!processAudioSharedListenerRef.current) {
        const sharedHandler = (event: MessageEvent) => {
          const { type, payload, id } = event.data;
          const pending = processAudioCallbacksRef.current.get(id);
          if (!pending) return;
          clearTimeout(pending.timer);
          processAudioCallbacksRef.current.delete(id);
          if (type === "RESULT") pending.resolve(payload.text || "");
          else if (type === "ERROR") pending.reject(new Error(payload.error || "STT processing failed"));
        };
        processAudioSharedListenerRef.current = sharedHandler;
        worker.addEventListener("message", sharedHandler);
      }

      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          processAudioCallbacksRef.current.delete(messageId);
          reject(new Error("STT processing timeout"));
        }, 30000);

        processAudioCallbacksRef.current.set(messageId, { resolve, reject, timer });
        worker.postMessage(
          { type: "PROCESS_AUDIO", payload: { audioData, type: "final", config: { sampleRate } }, id: messageId },
        );
      });
    },
    [],
  );

  // Restart workers if they fail
  const restartWorkers = useCallback(async () => {
    // Capture reference before cleanup
    const oldWorker = sttWorkerRef.current;

    // Remove shared listener from old worker before terminating it
    if (processAudioSharedListenerRef.current && oldWorker) {
      oldWorker.removeEventListener("message", processAudioSharedListenerRef.current);
    }
    processAudioSharedListenerRef.current = null;

    // Terminate existing workers
    if (oldWorker) {
      terminateWorker(oldWorker);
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

  // Cleanup workers and pending requests on unmount
  useEffect(() => {
    const pendingCallbacks = processAudioCallbacksRef.current;
    return () => {
      for (const { timer } of pendingCallbacks.values()) {
        clearTimeout(timer);
      }
      pendingCallbacks.clear();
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
    sttDownloadProgress,
    sttModelStatus,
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
