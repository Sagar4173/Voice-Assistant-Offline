import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { WorkerStatus } from "@/types";
import { webSpeechSTT } from "@/utils/webSpeechSTT";
import { toWhisperSampleRate } from "@/utils/audioUtils";
import { webSpeechFallbackAllowed } from "@/utils/webSpeechPolicy";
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
  webSpeechFallbackEnabled?: boolean;
  online?: boolean;
}

export function useWebWorkers({
  sttWorkerPath = "/workers/stt-worker.js?v=2",
  sttModelPath = "/models/Xenova/whisper-tiny.en/",
  onError,
  webSpeechFallbackEnabled = false,
  online = true,
}: UseWebWorkersOptions = {}) {
  const [status, setStatus] = useState<WorkerStatus>({
    stt: "idle",
  });

  const [capabilities, setCapabilities] = useState(getWorkerCapabilities());
  const [error, setError] = useState<string | null>(null);
  const [sttDownloadProgress, setSttDownloadProgress] = useState<number>(0);
  const [sttError, setSttError] = useState<string | undefined>();
  const [sttErrorCode, setSttErrorCode] = useState<string | null>(null);

  const sttModelStatus = useMemo(() => ({
    status: sttDownloadProgress > 0 && sttDownloadProgress < 1 ? "downloading" as const
      : status.stt === "idle" ? "idle" as const
      : status.stt === "initializing" || status.stt === "loading" ? "loading" as const
      : status.stt === "fallback" ? "fallback" as const
      : status.stt === "ready" ? "ready" as const
      : "error" as const,
    progress: sttDownloadProgress,
    error: sttError,
    code: sttErrorCode,
  }), [status.stt, sttDownloadProgress, sttError, sttErrorCode]);

  const sttWorkerRef = useRef<Worker | null>(null);
  const initializationPromiseRef = useRef<Promise<void> | null>(null);
  const statusRef = useRef(status);
  const initializedRef = useRef(false);
  // Ref mirror so message handlers read the current preference without
  // re-attaching listeners when it changes.
  const webSpeechFallbackRef = useRef(webSpeechFallbackEnabled);
  const onlineRef = useRef(online);
  useEffect(() => {
    webSpeechFallbackRef.current = webSpeechFallbackEnabled;
    onlineRef.current = online;
  }, [webSpeechFallbackEnabled, online]);

  // Single decision point: opt-in preference, online, and browser support.
  const fallbackAllowed = useCallback(
    () =>
      webSpeechFallbackAllowed({
        enabled: webSpeechFallbackRef.current,
        online: onlineRef.current,
        supported: webSpeechSTT.isSupported(),
      }),
    [],
  );
  const processAudioCallbacksRef = useRef<Map<string, { resolve: (v: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>>(new Map());
  const processAudioSharedListenerRef = useRef<((event: MessageEvent) => void) | null>(null);
  const modelStatusListenerRef = useRef<((event: MessageEvent) => void) | null>(null);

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

        // Controlled fault injection, used to verify the error -> fallback
        // path without touching worker paths. Enable with
        // NEXT_PUBLIC_SIMULATE_STT_FAILURE=1 (e.g. in .env.local).
        if (process.env.NEXT_PUBLIC_SIMULATE_STT_FAILURE === "1") {
          throw new Error("Simulated STT worker initialization failure");
        }

        // Initialize STT Worker
        const sttWorker = createWorkerWithFallback(sttWorkerPath, () => {
          if (fallbackAllowed()) {
            setStatus((prev) => ({ ...prev, stt: "fallback" }));
          } else {
            setStatus((prev) => ({ ...prev, stt: "error" }));
          }
        });

        if (sttWorker) {
          sttWorkerRef.current = sttWorker;

          // Attach the model-status listener at creation time (not keyed on
          // status) so download progress and load failures posted before the
          // init ack resolves are never dropped.
          modelStatusListenerRef.current = (event: MessageEvent) => {
            const { type, payload } = event.data || {};
            if (type === "MODEL_LOADED") {
              if (payload?.success) {
                console.log("useWebWorkers: STT model loaded, status ready");
                setSttError(undefined);
                setSttErrorCode(null);
                setStatus((prev) => ({ ...prev, stt: "ready" }));
              } else {
                setSttError(payload?.error || "Speech model failed to load");
                setSttErrorCode(payload?.code || null);
                // Web Speech is opt-in only: without the preference the real
                // STT error surfaces instead of a silent engine switch.
                if (fallbackAllowed()) {
                  setStatus((prev) => ({ ...prev, stt: "fallback" }));
                } else {
                  setStatus((prev) => ({ ...prev, stt: "error" }));
                }
              }
            }
            if (type === "LOAD_STATUS") {
              setSttDownloadProgress(payload?.progress || 0);
              if (payload?.status === "ready") setSttDownloadProgress(1);
              if (payload?.status === "error") {
                setSttError(payload?.error);
                setSttErrorCode(payload?.code || null);
              }
            }
          };
          sttWorker.addEventListener("message", modelStatusListenerRef.current);

          try {
            await initializeSTTWorker(sttWorker, sttModelPath);
            // The ack only means the worker script is alive; the model is
            // still downloading. MODEL_LOADED above drives loading -> ready.
            setStatus((prev) =>
              prev.stt === "initializing" ? { ...prev, stt: "loading" } : prev,
            );
            console.log("STT worker initialized, model loading in background");
          } catch (error) {
            console.warn(
              "STT worker initialization failed, continuing with Web Speech API fallback:",
              error,
            );
            if (fallbackAllowed()) {
              setStatus((prev) => ({ ...prev, stt: "fallback" }));
            } else {
              setSttError((prev) => prev || (error instanceof Error ? error.message : String(error)));
              setStatus((prev) => ({ ...prev, stt: "error" }));
            }
          }
        } else {
          console.warn(
            "STT worker creation failed, using Web Speech API fallback",
          );
          if (fallbackAllowed()) {
            setStatus((prev) => ({ ...prev, stt: "fallback" }));
          } else {
            setStatus((prev) => ({ ...prev, stt: "error" }));
          }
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
  // Whisper model finishes downloading/loading in the background.
  // (Listener is attached in initializeWorkersOnce so no messages are missed.)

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
          else if (type === "ERROR") {
            const failure = new Error(payload.error || "STT processing failed") as Error & { code?: string };
            if (payload.code) failure.code = payload.code;
            pending.reject(failure);
          }
        };
        processAudioSharedListenerRef.current = sharedHandler;
        worker.addEventListener("message", sharedHandler);
      }

      // Whisper's feature extractor never resamples, so convert capture audio
      // (44.1/48 kHz) here. The caller's array is left untouched.
      const prepared = toWhisperSampleRate(audioData, sampleRate);

      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          processAudioCallbacksRef.current.delete(messageId);
          reject(new Error("STT processing timeout"));
        }, 30000);

        processAudioCallbacksRef.current.set(messageId, { resolve, reject, timer });
        worker.postMessage(
          {
            type: "PROCESS_AUDIO",
            payload: {
              audioData: prepared.audioData,
              type: "final",
              config: { sampleRate: prepared.sampleRate },
            },
            id: messageId,
          },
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

    // Remove the model-status listener from the old worker as well
    if (modelStatusListenerRef.current && oldWorker) {
      oldWorker.removeEventListener("message", modelStatusListenerRef.current);
    }
    modelStatusListenerRef.current = null;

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

  // Retry a failed model load in the worker that is already running: the worker
  // re-runs its install check, so a model that has been installed since the last
  // attempt loads without rebuilding the worker. Falls back to a full restart
  // when no worker exists (creation failed, or it was terminated).
  const retrySttModel = useCallback(async () => {
    const worker = sttWorkerRef.current;
    if (!worker) {
      await restartWorkers();
      return;
    }

    setSttError(undefined);
    setSttErrorCode(null);
    setSttDownloadProgress(0);
    setStatus((prev) => ({ ...prev, stt: "loading" }));
    worker.postMessage({ type: "INITIALIZE", payload: { modelPath: sttModelPath }, id: "retry" });
  }, [restartWorkers, sttModelPath]);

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
    sttError,
    areWorkersReady,

    // Actions
    initializeWorkers: initializeWorkersOnce,
    processAudio,
    restartWorkers,
    retrySttModel,

    // Utilities
    getWorkerStatus,

    // Direct worker access (for advanced use cases)
    sttWorker: sttWorkerRef.current,
  };
}
