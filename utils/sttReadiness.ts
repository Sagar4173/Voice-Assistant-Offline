/**
 * Waiting for the speech engine to finish loading.
 *
 * A recording can end while the Whisper model is still initialising. Dropping
 * that audio would throw away the user's speech and then blame the audio, so the
 * caller waits for a terminal status instead. DOM-free: the status reader, clock
 * and sleep are injected, so the wait can be driven deterministically in tests.
 */

export interface SttReadinessOptions {
  timeoutMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Statuses that will never become ready on their own. */
function isTerminalFailure(status: string | undefined): boolean {
  return status === "error" || status === "fallback";
}

/**
 * Resolves true once the engine reports "ready", false if it failed or the
 * timeout elapsed first.
 */
export async function waitForSttReady(
  readStatus: () => string | undefined,
  {
    timeoutMs = 30000,
    pollMs = 150,
    now = Date.now,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  }: SttReadinessOptions = {},
): Promise<boolean> {
  const deadline = now() + timeoutMs;

  for (;;) {
    const status = readStatus();
    if (status === "ready") return true;
    if (isTerminalFailure(status)) return false;
    if (now() >= deadline) return false;
    await sleep(pollMs);
  }
}
