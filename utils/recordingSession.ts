/**
 * Recording termination rules for the voice button.
 *
 * A stop can land before the clip is long enough for a recogniser to do
 * anything with it. That case must still end the capture: the recorder has to
 * be released and the UI reset, otherwise the microphone stays open and the
 * button stays stuck on "Recording". The decision lives here, as plain data,
 * so every termination path and the tests share one rule.
 */

/** Clips shorter than this are treated as an accidental tap, not speech. */
export const MIN_RECORDING_DURATION_MS = 1500;

export interface RecordingStopDecision {
  /** Too short to transcribe: drop the clip and ask for a longer one. */
  discard: boolean;
  /** How long the clip actually ran, clamped so a clock oddity cannot poison it. */
  elapsedMs: number;
}

/** Elapsed recording time in milliseconds, clamped to a sane range. */
export function clampElapsedMs(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs)) return 0;
  return Math.max(0, Math.round(elapsedMs));
}

/**
 * Whether a stop must discard the clip. Terminating is never optional: callers
 * stop the recorder and reset the UI in both branches.
 */
export function decideRecordingStop(elapsedMs: number): RecordingStopDecision {
  const elapsed = clampElapsedMs(elapsedMs);
  return { discard: elapsed < MIN_RECORDING_DURATION_MS, elapsedMs: elapsed };
}

/** One decimal place, never below 0.1s, for user-facing duration text. */
export function formatRecordingSeconds(elapsedMs: number): string {
  const seconds = Math.max(0.1, clampElapsedMs(elapsedMs) / 1000);
  return seconds.toFixed(1);
}
