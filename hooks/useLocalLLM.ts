import { useEffect, useState } from "react";
import { localLLM, type LocalLLMMessage, type LocalLLMState } from "@/utils/llmClient";

export type { LocalLLMMessage, LocalLLMState } from "@/utils/llmClient";

/**
 * Subscribes to the shared local-LLM client. Several components may call this
 * hook: they all read one worker's state and share its single model instance.
 * Nothing loads until `ensureLoaded()` is called.
 */
export function useLocalLLM() {
  const [state, setState] = useState<LocalLLMState>(() => localLLM.getSnapshot());

  useEffect(() => localLLM.subscribe(setState), []);

  return {
    state,
    /** Explicit load (Settings → Load Model). Rejects only through `state`. */
    startLoad: () => {
      void localLLM.retryLoad().catch(() => {});
    },
    /** Loads on demand, e.g. when the local fallback is first needed. */
    ensureLoaded: (): Promise<void> => localLLM.ensureLoaded(),
    generateResponse: (text: string, history?: LocalLLMMessage[]): Promise<string> =>
      localLLM.generateResponse(text, history),
    /**
     * Removes the installed model (Settings → Remove model). Resolves with the
     * model caches that were deleted; the app shell is never touched.
     */
    removeModel: (): Promise<{ removedCaches: string[] }> => localLLM.removeModel(),
    isAvailable: state.status === "ready",
  };
}
