/**
 * Pure mapping from the capture hook's RMS level (0..1) to the bar heights of
 * the record control's level ring. Deterministic so a frame never invents a
 * bar shape; only the overall amplitude follows the microphone.
 */

export const LEVEL_BAR_COUNT = 40;

/** Smallest visible bar so the ring reads as an instrument at rest. */
export const MIN_BAR_SCALE = 0.12;

export function normalizeAudioLevel(level: number | null | undefined): number {
  if (typeof level !== "number" || !Number.isFinite(level) || level <= 0) {
    return 0;
  }
  // RMS is perceptually quiet: sqrt lifts quiet speech into the visible range.
  return Math.sqrt(Math.min(1, level));
}

export function barScale(
  index: number,
  count: number,
  normalized: number,
): number {
  const safeCount = Math.max(1, Math.floor(count));
  const i = ((Math.floor(index) % safeCount) + safeCount) % safeCount;
  const level = Math.min(1, Math.max(0, Number.isFinite(normalized) ? normalized : 0));
  if (level <= 0) return MIN_BAR_SCALE;
  const t = safeCount === 1 ? 0.5 : i / (safeCount - 1);
  // Symmetric envelope keeps the ring balanced around the control, with a slow
  // ripple so adjacent bars never sit at identical heights.
  const envelope = 0.35 + 0.65 * Math.sin(Math.PI * t);
  const ripple = 0.82 + 0.18 * Math.sin(t * Math.PI * 6 + 0.7);
  const scaled = level * envelope * ripple;
  return Math.min(1, Math.max(MIN_BAR_SCALE, scaled));
}
