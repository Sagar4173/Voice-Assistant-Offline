import { useState, useEffect, useRef, useCallback } from "react";
import { WorkerStatus } from "@/types";
import {
  createWorkerWithFallback,
  initializeSTTWorker,
  initializeTTSWorker,
  terminateWorker,
  getWorkerCapabilities,
} from "@/utils/workerHelpers";
import { ttsEngine } from "@/utils/ttsEngine";
import { webSpeechSTT } from "@/utils/webSpeechSTT";

interface UseWebWorkersOptions {
  sttWorkerPath?: string;
  ttsWorkerPath?: string;
  sttModelPath?: string;
  ttsModelPath?: string;
  onError?: (error: Error) => void;
}

export function useWebWorkers({
  sttWorkerPath = "/workers/stt-worker.js",
  ttsWorkerPath = "/workers/tts-worker.js",
  sttModelPath = "/models/whisper-base.wasm",
  ttsModelPath = "/models/tts-model.bin",
  onError,
}: UseWebWorkersOptions = {}) {
  const [status, setStatus] = useState<WorkerStatus>({
    stt: "idle",
    tts: "idle",
  });

  const [capabilities, setCapabilities] = useState(getWorkerCapabilities());
  const [error, setError] = useState<string | null>(null);

  const sttWorkerRef = useRef<Worker | null>(null);
  const ttsWorkerRef = useRef<Worker | null>(null);
  const initializationPromiseRef = useRef<Promise<void> | null>(null);
  const statusRef = useRef(status);
  const initializedRef = useRef(false); // Track if we've already initialized

  // Update status ref when status changes
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Initialize workers
  const initializeWorkers = useCallback(async () => {
    // Prevent multiple simultaneous initializations
    if (initializationPromiseRef.current) {
      console.log("Workers already initializing, waiting for completion...");
      return initializationPromiseRef.current;
    }

    // Don't re-initialize if workers are already ready
    if (
      statusRef.current.stt === "ready" &&
      statusRef.current.tts === "ready"
    ) {
      return;
    }

    if (!capabilities.webWorkers) {
      const error = new Error("Web Workers are not supported in this browser");
      setError(error.message);
      onError?.(error);
      return;
    }

    const initPromise = (async () => {
      try {
        setStatus({ stt: "initializing", tts: "initializing" });
        setError(null);

        // Clean up existing workers first
        if (sttWorkerRef.current) {
          terminateWorker(sttWorkerRef.current);
          sttWorkerRef.current = null;
        }
        if (ttsWorkerRef.current) {
          terminateWorker(ttsWorkerRef.current);
          ttsWorkerRef.current = null;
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
            console.error("STT worker initialization failed:", error);
            setStatus((prev) => ({ ...prev, stt: "error" }));
          }
        } else {
          setStatus((prev) => ({ ...prev, stt: "error" }));
        }

        // Initialize TTS Worker
        const ttsWorker = createWorkerWithFallback(ttsWorkerPath, () => {
          setStatus((prev) => ({ ...prev, tts: "error" }));
        });

        if (ttsWorker) {
          ttsWorkerRef.current = ttsWorker;

          try {
            await initializeTTSWorker(ttsWorker, ttsModelPath);
            setStatus((prev) => ({ ...prev, tts: "ready" }));
            console.log("TTS worker initialized successfully");
          } catch (error) {
            console.error("TTS worker initialization failed:", error);
            setStatus((prev) => ({ ...prev, tts: "error" }));
          }
        } else {
          setStatus((prev) => ({ ...prev, tts: "error" }));
        }

        console.log("Worker initialization completed");
      } catch (error) {
        const err = error as Error;
        setError(err.message);
        setStatus({ stt: "error", tts: "error" });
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
    ttsWorkerPath,
    sttModelPath,
    ttsModelPath,
    onError,
  ]);

  // Memoized initialization function
  const initializeWorkersOnce = useCallback(async () => {
    if (initializedRef.current) {
      console.log("useWebWorkers: Already initialized, skipping");
      return;
    }

    // Prevent multiple simultaneous initializations
    if (initializationPromiseRef.current) {
      console.log("Workers already initializing, waiting for completion...");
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
        setStatus({ stt: "initializing", tts: "initializing" });
        setError(null);

        // Clean up existing workers first
        if (sttWorkerRef.current) {
          terminateWorker(sttWorkerRef.current);
          sttWorkerRef.current = null;
        }
        if (ttsWorkerRef.current) {
          terminateWorker(ttsWorkerRef.current);
          ttsWorkerRef.current = null;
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
              error
            );
            setStatus((prev) => ({ ...prev, stt: "fallback" }));
            // Don't throw - we have Web Speech API as fallback
            // The voice assistant will work fine without the STT worker
          }
        } else {
          console.warn(
            "STT worker creation failed, using Web Speech API fallback"
          );
          setStatus((prev) => ({ ...prev, stt: "fallback" }));
        }

        // Initialize TTS Worker
        const ttsWorker = createWorkerWithFallback(ttsWorkerPath, () => {
          setStatus((prev) => ({ ...prev, tts: "error" }));
        });

        if (ttsWorker) {
          ttsWorkerRef.current = ttsWorker;

          try {
            await initializeTTSWorker(ttsWorker, ttsModelPath);
            setStatus((prev) => ({ ...prev, tts: "ready" }));
            console.log("TTS worker initialized successfully");
          } catch (error) {
            console.error("TTS worker initialization failed:", error);
            setStatus((prev) => ({ ...prev, tts: "error" }));
            // Don't throw here - at least one worker might be working
          }
        } else {
          setStatus((prev) => ({ ...prev, tts: "error" }));
        }

        console.log("Worker initialization completed");
      } catch (error) {
        const err = error as Error;
        console.error("Worker initialization error:", err);
        setError(err.message);
        setStatus({ stt: "error", tts: "error" });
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
    ttsWorkerPath,
    sttModelPath,
    ttsModelPath,
    onError,
  ]);

  // Initialize workers on mount - only once
  useEffect(() => {
    initializeWorkersOnce().catch(console.error);
  }, [initializeWorkersOnce]);

  // Re-check capabilities if they change
  useEffect(() => {
    const newCapabilities = getWorkerCapabilities();
    setCapabilities(newCapabilities);
  }, []);

  // Process audio with STT worker
  const processAudio = useCallback(
    async (audioData: Float32Array): Promise<string> => {
      if (!sttWorkerRef.current || status.stt !== "ready") {
        throw new Error("STT worker is not ready");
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

              // If worker returns empty text and Web Speech API is available, try fallback
              if (!text.trim() && webSpeechSTT.isSupported()) {
                console.log(
                  "processAudio: Worker returned empty text, trying Web Speech API fallback"
                );

                // Use Web Speech API as fallback
                webSpeechSTT
                  .recognizeFromAudio(audioData)
                  .then((result) => {
                    console.log("processAudio: Web Speech API result:", result);
                    resolve(result.text);
                  })
                  .catch((fallbackError) => {
                    console.warn(
                      "processAudio: Web Speech API fallback failed:",
                      fallbackError
                    );
                    resolve(""); // Return empty string rather than throwing error
                  });
              } else {
                resolve(text);
              }
            } else if (type === "ERROR") {
              // If worker errors and Web Speech API is available, try fallback
              if (webSpeechSTT.isSupported()) {
                console.log(
                  "processAudio: Worker error, trying Web Speech API fallback"
                );

                webSpeechSTT
                  .recognizeFromAudio(audioData)
                  .then((result) => {
                    console.log(
                      "processAudio: Web Speech API fallback result:",
                      result
                    );
                    resolve(result.text);
                  })
                  .catch((fallbackError) => {
                    console.warn(
                      "processAudio: Web Speech API fallback failed:",
                      fallbackError
                    );
                    reject(new Error(payload.error || "STT processing failed"));
                  });
              } else {
                reject(new Error(payload.error || "STT processing failed"));
              }
            }
          }
        };

        worker.addEventListener("message", handleMessage);
        worker.postMessage({
          type: "PROCESS_AUDIO",
          payload: { audioData },
          id: messageId,
        });

        // Timeout after 30 seconds
        setTimeout(() => {
          worker.removeEventListener("message", handleMessage);
          reject(new Error("STT processing timeout"));
        }, 30000);
      });
    },
    [status.stt]
  );

  // Synthesize speech with real TTS engine
  const synthesizeSpeech = useCallback(
    async (text: string, voiceSettings?: any): Promise<ArrayBuffer> => {
      try {
        console.log(
          "synthesizeSpeech: Starting real TTS synthesis for:",
          text.substring(0, 50) + "..."
        );

        // Initialize TTS engine if not already initialized
        await ttsEngine.initialize();

        // Use real Web Speech API for synthesis
        const audioBuffer = await ttsEngine.synthesize(text, {
          rate: voiceSettings?.speed || 1.0,
          pitch: voiceSettings?.pitch || 1.0,
          volume: voiceSettings?.volume || 1.0,
          voice: voiceSettings?.voice || "en-US",
        });

        console.log("synthesizeSpeech: Real TTS synthesis completed");
        return audioBuffer.buffer as ArrayBuffer;
      } catch (error) {
        console.error(
          "synthesizeSpeech: Real TTS failed, falling back to worker coordination:",
          error
        );

        // Fallback to worker coordination if real TTS fails
        if (!ttsWorkerRef.current || status.tts !== "ready") {
          throw new Error("TTS engine and worker are not ready");
        }

        return new Promise((resolve, reject) => {
          const worker = ttsWorkerRef.current!;
          const messageId = Math.random().toString(36).substring(2);

          const handleMessage = (event: MessageEvent) => {
            const { type, payload, id } = event.data;

            if (id === messageId) {
              worker.removeEventListener("message", handleMessage);

              if (type === "AUDIO_READY") {
                resolve(payload.audioBuffer);
              } else if (type === "ERROR") {
                reject(new Error(payload.error || "TTS synthesis failed"));
              }
            }
          };

          worker.addEventListener("message", handleMessage);
          worker.postMessage({
            type: "SYNTHESIZE",
            payload: { text, voiceSettings },
            id: messageId,
          });

          // Timeout after 30 seconds
          setTimeout(() => {
            worker.removeEventListener("message", handleMessage);
            reject(new Error("TTS synthesis timeout"));
          }, 30000);
        });
      }
    },
    [status.tts]
  );

  // Restart workers if they fail
  const restartWorkers = useCallback(async () => {
    // Terminate existing workers
    if (sttWorkerRef.current) {
      terminateWorker(sttWorkerRef.current);
      sttWorkerRef.current = null;
    }

    if (ttsWorkerRef.current) {
      terminateWorker(ttsWorkerRef.current);
      ttsWorkerRef.current = null;
    }

    // Reset status and initialization flag
    setStatus({ stt: "idle", tts: "idle" });
    setError(null);
    initializedRef.current = false;

    // Reinitialize using the same function
    initializationPromiseRef.current = null;
    await initializeWorkersOnce();
  }, [initializeWorkersOnce]);

  // Check if workers are ready (including fallback mode)
  const areWorkersReady = useCallback((): boolean => {
    const sttReady = status.stt === "ready" || status.stt === "fallback";
    const ttsReady = status.tts === "ready" || status.tts === "fallback";
    return sttReady && ttsReady;
  }, [status]);

  // Get worker status for debugging
  const getWorkerStatus = useCallback(() => {
    return {
      status,
      capabilities,
      error,
      sttWorkerExists: !!sttWorkerRef.current,
      ttsWorkerExists: !!ttsWorkerRef.current,
    };
  }, [status, capabilities, error]);

  // Cleanup workers on unmount
  useEffect(() => {
    return () => {
      if (sttWorkerRef.current) {
        terminateWorker(sttWorkerRef.current);
      }
      if (ttsWorkerRef.current) {
        terminateWorker(ttsWorkerRef.current);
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
    initializeWorkers,
    processAudio,
    synthesizeSpeech,
    restartWorkers,

    // Utilities
    getWorkerStatus,

    // Direct worker access (for advanced use cases)
    sttWorker: sttWorkerRef.current,
    ttsWorker: ttsWorkerRef.current,
  };
}
