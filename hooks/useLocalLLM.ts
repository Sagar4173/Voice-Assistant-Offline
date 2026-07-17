import { useState, useEffect, useRef, useCallback } from "react";
import type { LLMWorkerStatus } from "@/types";

interface LLMState {
  status: LLMWorkerStatus;
  progress: number;
  error: string | null;
  model: string | null;
}

export function useLocalLLM() {
  const workerRef = useRef<Worker | null>(null);
  const [state, setState] = useState<LLMState>({
    status: "idle",
    progress: 0,
    error: null,
    model: null,
  });
  const loadStartedRef = useRef(false);
  const generateCallbacksRef = useRef<Map<string, { resolve: (v: string) => void; reject: (e: Error) => void }>>(new Map());
  const timeoutIdsRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const startLoad = useCallback(() => {
    if (loadStartedRef.current) return;
    loadStartedRef.current = true;
    setState({ status: "initializing", progress: 0, error: null, model: null });

    try {
      const worker = new Worker("/workers/llm-worker.js");
      workerRef.current = worker;

      worker.addEventListener("message", (event) => {
        const { type, payload, id } = event.data;

        switch (type) {
          case "WORKER_READY":
            setState((prev) => ({ ...prev, status: "loading" }));
            worker.postMessage({ type: "INITIALIZE" });
            break;

          case "INITIALIZED":
            if (!workerRef.current) return;
            workerRef.current.postMessage({ type: "GET_STATUS" });
            break;

          case "LOAD_STATUS":
            if (payload.status === "ready") {
              setState({ status: "ready", progress: 1, error: null, model: payload.model });
            } else if (payload.status === "downloading") {
              setState((prev) => ({ ...prev, status: "loading", progress: payload.progress || 0 }));
            } else if (payload.status === "loading") {
              setState((prev) => ({ ...prev, status: "loading", progress: 0 }));
            } else if (payload.status === "error") {
              setState((prev) => ({
                ...prev,
                status: "error",
                error: payload.error || "Failed to load LLM model",
              }));
            }
            break;

          case "STATUS":
            if (payload.isLoaded) {
              setState({ status: "ready", progress: 1, error: null, model: payload.model });
            } else if (payload.isLoading) {
              setState((prev) => ({ ...prev, status: "loading" }));
            }
            break;

          case "RESULT":
            if (id && generateCallbacksRef.current.has(id)) {
              const cb = generateCallbacksRef.current.get(id)!;
              generateCallbacksRef.current.delete(id);
              cb.resolve(payload.text || "");
            }
            break;

          case "ERROR":
            if (id && generateCallbacksRef.current.has(id)) {
              const cb = generateCallbacksRef.current.get(id)!;
              generateCallbacksRef.current.delete(id);
              cb.reject(new Error(payload.error || "LLM error"));
            }
            break;
        }
      });

      worker.addEventListener("error", (err) => {
        setState({ status: "error", progress: 0, error: err.message || "Worker error", model: null });
      });
    } catch (error) {
      setState({ status: "error", progress: 0, error: (error as Error).message, model: null });
    }
  }, []);

  const generateResponse = useCallback(
    async (text: string, history: Array<{ role: string; content: string }> = []): Promise<string> => {
      const worker = workerRef.current;
      if (!worker || state.status !== "ready") {
        throw new Error("Local AI model is not ready yet");
      }

      return new Promise((resolve, reject) => {
        const id = Math.random().toString(36).substring(2) + Date.now().toString(36);
        generateCallbacksRef.current.set(id, { resolve, reject });

        worker.postMessage({
          type: "GENERATE",
          payload: { text, history },
          id,
        });

        const timeoutId = setTimeout(() => {
          timeoutIdsRef.current.delete(timeoutId);
          if (generateCallbacksRef.current.has(id)) {
            generateCallbacksRef.current.delete(id);
            reject(new Error("Local AI generation timed out"));
          }
        }, 60000);
        timeoutIdsRef.current.add(timeoutId);
      });
    },
    [state.status],
  );

  const retry = useCallback(() => {
    loadStartedRef.current = false;
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    setState({ status: "idle", progress: 0, error: null, model: null });
    startLoad();
  }, [startLoad]);

  useEffect(() => {
    const timeoutIds = timeoutIdsRef.current;
    const generateCallbacks = generateCallbacksRef.current;
    return () => {
      for (const tid of timeoutIds) clearTimeout(tid);
      timeoutIds.clear();
      generateCallbacks.clear();
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
    };
  }, []);

  return {
    state,
    startLoad,
    generateResponse,
    retry,
    isAvailable: state.status === "ready",
  };
}
