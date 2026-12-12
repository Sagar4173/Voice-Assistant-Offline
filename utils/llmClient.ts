import type { LLMWorkerStatus, LocalLLMErrorCode } from "@/types";

export interface LocalLLMState {
  status: LLMWorkerStatus;
  progress: number;
  error: string | null;
  code: LocalLLMErrorCode | null;
  model: string | null;
}

export interface LocalLLMMessage {
  role: string;
  content: string;
}

interface WorkerLike {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  terminate?(): void;
}

export type WorkerFactory = () => WorkerLike;

const WORKER_URL = "/workers/llm-worker.js";
/** Every cache holding model weights; revision-suffixed (public/sw.js). */
export const MODEL_CACHE_PREFIX = "voice-assistant-models-";
const LOAD_TIMEOUT_MS = 240_000;
const GENERATE_TIMEOUT_MS = 130_000;

interface CacheStorageLike {
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
}

/**
 * Deletes every model cache and nothing else: the app shell lives in
 * `voice-assistant-*` caches that this prefix never matches. Returns the cache
 * names actually removed, so a caller can tell "removed" from "nothing there".
 */
export async function deleteModelCaches(
  storage: CacheStorageLike | undefined = typeof caches === "undefined" ? undefined : caches,
): Promise<string[]> {
  if (!storage) return [];
  const removed: string[] = [];
  for (const name of await storage.keys()) {
    if (!name.startsWith(MODEL_CACHE_PREFIX)) continue;
    if (await storage.delete(name)) removed.push(name);
  }
  return removed;
}

const INITIAL_STATE: LocalLLMState = {
  status: "idle",
  progress: 0,
  error: null,
  code: null,
  model: null,
};

function statusForCode(code: LocalLLMErrorCode | null): LLMWorkerStatus {
  if (code === "MODEL_NOT_INSTALLED") return "not-installed";
  if (code === "MODEL_CORRUPT") return "corrupt";
  return "error";
}

function asErrorCode(value: unknown): LocalLLMErrorCode | null {
  if (
    value === "MODEL_NOT_INSTALLED" ||
    value === "MODEL_CORRUPT" ||
    value === "MODEL_LOAD_FAILED" ||
    value === "MODEL_NOT_LOADED" ||
    value === "MODEL_PROBE_FAILED"
  ) {
    return value;
  }
  return null;
}

/**
 * Owns the single LLM worker for the whole page. The worker is created on the
 * first `ensureLoaded()` call — never at import time, so nothing loads or
 * downloads a model on startup — and every consumer (chat page, settings)
 * shares this one instance and its state.
 */
export class LocalLLMClient {
  private worker: WorkerLike | null = null;
  private state: LocalLLMState = { ...INITIAL_STATE };
  private listeners = new Set<(state: LocalLLMState) => void>();
  private pending = new Map<
    string,
    { resolve: (value: string) => void; reject: (error: Error) => void }
  >();
  private loadWaiters: {
    resolve: () => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private loadPromise: Promise<void> | null = null;
  /** Resolved when the worker acknowledges UNLOAD; bounded by its own timer. */
  private unloadWaiters: Array<() => void> = [];
  private nextId = 1;

  constructor(private readonly createWorker: WorkerFactory = () => new Worker(WORKER_URL)) {}

  getSnapshot = (): LocalLLMState => this.state;

  subscribe = (listener: (state: LocalLLMState) => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    for (const listener of this.listeners) listener(this.state);
  }

  private patch(update: Partial<LocalLLMState>): void {
    this.state = { ...this.state, ...update };
    this.emit();
  }

  private getWorker(): WorkerLike {
    if (!this.worker) {
      this.worker = this.createWorker();
      this.worker.addEventListener("message", this.handleMessage);
    }
    return this.worker;
  }

  private settleLoad(error?: Error): void {
    const waiters = this.loadWaiters;
    if (!waiters) return;
    this.loadWaiters = null;
    clearTimeout(waiters.timer);
    if (error) waiters.reject(error);
    else waiters.resolve();
  }

  private handleMessage = (event: MessageEvent): void => {
    const data = (event.data ?? {}) as {
      type?: string;
      payload?: Record<string, unknown>;
      id?: string;
    };
    const payload = data.payload ?? {};

    if (data.type === "LOAD_STATUS") {
      const phase = payload.status;
      const code = asErrorCode(payload.code);

      if (phase === "ready") {
        this.patch({
          status: "ready",
          progress: 1,
          error: null,
          code: null,
          model: (payload.model as string) ?? this.state.model,
        });
        this.settleLoad();
      } else if (phase === "error") {
        const message = (payload.error as string) || "The local AI model failed to load.";
        const resolvedCode = code ?? "MODEL_LOAD_FAILED";
        this.patch({
          status: statusForCode(resolvedCode),
          progress: 0,
          error: message,
          code: resolvedCode,
        });
        this.settleLoad(new Error(message));
      } else {
        this.patch({
          status: "loading",
          progress: typeof payload.progress === "number" ? payload.progress : this.state.progress,
          error: null,
          code: null,
          model: (payload.model as string) ?? this.state.model,
        });
      }
      return;
    }

    if (data.type === "INITIALIZED") {
      if (payload.status === "ready") {
        this.patch({ status: "ready", progress: 1, error: null, code: null });
        this.settleLoad();
      } else if (payload.status === "error" && !this.loadWaiters) {
        // Already settled through LOAD_STATUS; nothing left to reject.
      }
      return;
    }

    if (data.type === "UNLOADED") {
      const done = this.unloadWaiters.splice(0);
      this.patch({ ...INITIAL_STATE });
      for (const resolve of done) resolve();
      return;
    }

    if (data.type === "RESULT" || data.type === "ERROR") {
      const id = data.id;
      if (!id) return;
      const waiter = this.pending.get(id);
      if (!waiter) return;
      this.pending.delete(id);

      if (data.type === "RESULT") {
        waiter.resolve(String(payload.text ?? ""));
      } else {
        const code = asErrorCode(payload.code);
        const message = (payload.error as string) || "Local AI generation failed.";
        if (code === "MODEL_NOT_INSTALLED" || code === "MODEL_CORRUPT") {
          this.patch({ status: statusForCode(code), error: message, code, progress: 0 });
        }
        waiter.reject(new Error(message));
      }
    }
  };

  /** Loads the worker and the local model, at most once per successful load. */
  ensureLoaded = (): Promise<void> => {
    if (this.state.status === "ready") return Promise.resolve();
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.settleLoad(new Error("Loading the local AI model timed out."));
      }, LOAD_TIMEOUT_MS);
      this.loadWaiters = { resolve, reject, timer };

      try {
        this.patch({
          status: "loading",
          progress: 0,
          error: null,
          code: null,
        });
        this.getWorker().postMessage({ type: "INITIALIZE", id: `load-${this.nextId++}` });
      } catch (error) {
        this.settleLoad(error as Error);
      }
    }).finally(() => {
      this.loadPromise = null;
    });

    return this.loadPromise;
  };

  /**
   * Explicit "Load Model" action: retries after a failed or refused load.
   * Concurrent callers (the chat fallback and the settings button) must share
   * the one in-flight load — resetting `loadPromise` here would orphan the
   * existing waiter and its timeout.
   */
  retryLoad = (): Promise<void> => this.ensureLoaded();

  generateResponse = (text: string, history: LocalLLMMessage[] = []): Promise<string> => {
    if (this.state.status !== "ready") {
      return Promise.reject(new Error("Local AI model is not ready yet"));
    }
    const id = `gen-${this.nextId++}`;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error("Local AI generation timed out"));
      }, GENERATE_TIMEOUT_MS);

      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });

      try {
        this.getWorker().postMessage({
          type: "GENERATE",
          payload: { text, history },
          id,
        });
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error as Error);
      }
    });
  };

  /**
   * Removes the installed model: abandons everything in flight, unloads and
   * terminates the worker (dropping the pipeline and its WASM heap) and deletes
   * only the model caches. The app shell and the other caches are untouched, and
   * the next load starts from a fresh worker reading /models/ again, so nothing
   * can serve a model that is no longer installed.
   */
  removeModel = async (
    storage?: CacheStorageLike,
  ): Promise<{ removedCaches: string[] }> => {
    const removed = new Error("The local AI model was removed.");
    this.settleLoad(removed);
    for (const [id, waiter] of this.pending) {
      this.pending.delete(id);
      waiter.reject(removed);
    }
    if (this.worker) {
      const worker = this.worker;
      // Let the worker dispose the pipeline and free its WASM heap, but never
      // wait on it for longer than a moment: terminate() releases the same
      // memory if the acknowledgement does not arrive.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.unloadWaiters = this.unloadWaiters.filter((waiter) => waiter !== done);
          resolve();
        }, 2000);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        this.unloadWaiters.push(done);
        try {
          worker.postMessage({ type: "UNLOAD" });
        } catch {
          // A worker that cannot take the message is being discarded anyway.
          this.unloadWaiters = this.unloadWaiters.filter((waiter) => waiter !== done);
          clearTimeout(timer);
          resolve();
        }
      });
      worker.terminate?.();
    }
    this.worker = null;
    this.loadPromise = null;
    this.patch({ ...INITIAL_STATE });

    let removedCaches: string[] = [];
    try {
      removedCaches = await deleteModelCaches(storage);
    } catch (error) {
      // The unload above already succeeded; a cache that cannot be removed is
      // reported by the caller instead of leaving the UI claiming success.
      this.patch({ ...INITIAL_STATE, error: (error as Error).message });
      throw error;
    }
    return { removedCaches };
  };

  /** Test seam: drops the worker and all state without touching storage. */
  destroy(): void {
    this.settleLoad(new Error("Local AI client destroyed"));
    for (const [id, waiter] of this.pending) {
      waiter.reject(new Error("Local AI client destroyed"));
      this.pending.delete(id);
    }
    this.worker?.terminate?.();
    this.worker = null;
    this.loadPromise = null;
    this.state = { ...INITIAL_STATE };
    this.emit();
  }
}

/** The one client instance shared by the chat page and the settings panel. */
export const localLLM = new LocalLLMClient();
