/**
 * Frame-stepping silence detector used by the recorder.
 *
 * DOM-free on purpose: the analyser, clock and frame scheduler are injected, so
 * the loop can be driven deterministically from tests.
 */

/** Quiet for longer than this while recording stops the recording. */
export const VAD_SILENCE_TIMEOUT_MS = 800;

/** `null` means "no trustworthy measurement" (never "silence"). */
export type LevelReading = number | null;

export interface VadMonitorOptions {
  readLevel: () => LevelReading;
  onLevel: (rms: LevelReading) => void;
  onSilence: () => void;
  threshold: () => number;
  silenceTimeoutMs?: number;
  now?: () => number;
  schedule?: (callback: () => void) => number;
  cancel?: (handle: number) => void;
}

export interface VadMonitor {
  start: () => void;
  stop: () => void;
  isRunning: () => boolean;
}

function defaultSchedule(callback: () => void): number {
  if (typeof requestAnimationFrame === "function") {
    return requestAnimationFrame(() => callback());
  }
  return setTimeout(callback, 16) as unknown as number;
}

function defaultCancel(handle: number): void {
  if (typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(handle);
    return;
  }
  clearTimeout(handle);
}

export function createVadMonitor(options: VadMonitorOptions): VadMonitor {
  const schedule = options.schedule ?? defaultSchedule;
  const cancel = options.cancel ?? defaultCancel;
  const now = options.now ?? (() => Date.now());
  const silenceTimeoutMs = options.silenceTimeoutMs ?? VAD_SILENCE_TIMEOUT_MS;

  let running = false;
  let handle: number | null = null;
  let silentSince: number | null = null;

  const tick = () => {
    handle = null;
    if (!running) return;

    let rms: LevelReading;
    try {
      rms = options.readLevel();
    } catch {
      rms = null;
    }

    if (rms === null) {
      // Unknown is not silence: report no level and restart the silence window,
      // so a stretch without measurements never counts towards the timeout.
      options.onLevel(null);
      silentSince = null;
    } else {
      options.onLevel(rms);
      if (rms < options.threshold()) {
        if (silentSince === null) {
          silentSince = now();
        } else if (now() - silentSince > silenceTimeoutMs) {
          running = false;
          silentSince = null;
          options.onSilence();
          return;
        }
      } else {
        silentSince = null;
      }
    }

    if (running) handle = schedule(tick);
  };

  return {
    start() {
      if (running) return;
      running = true;
      silentSince = null;
      handle = schedule(tick);
    },
    stop() {
      running = false;
      silentSince = null;
      if (handle !== null) cancel(handle);
      handle = null;
    },
    isRunning: () => running,
  };
}
