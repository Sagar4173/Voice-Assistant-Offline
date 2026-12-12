import React from "react";
import { Loader2, Mic, Square } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { LevelRing } from "./LevelRing";

export type VoiceControlMode = "idle" | "recording" | "processing" | "preparing";

export interface VoiceControlProps {
  mode: VoiceControlMode;
  /** Live RMS level from the capture hook, 0..1. */
  level: number;
  /** Elapsed capture time, already formatted (e.g. "0:07"). */
  durationLabel: string;
  disabled?: boolean;
  onClick: () => void;
  /** True when recognition is running through the browser service. */
  engineFallback?: boolean;
  className?: string;
}

const CAPTION = "mt-1 max-w-[34ch] text-micro leading-relaxed text-ink-subtle";

/**
 * The record control. One large target with three clearly different faces:
 * idle (amber, mic), listening (red, square, live level ring + timer) and
 * transcribing (disabled, amber sweep). State changes are announced once in
 * the live region below the button rather than in the button's own label.
 */
export function VoiceControl({
  mode,
  level,
  durationLabel,
  disabled = false,
  onClick,
  engineFallback = false,
  className,
}: VoiceControlProps) {
  const isRecording = mode === "recording";
  const isBusy = mode === "processing" || mode === "preparing";
  const isIdle = mode === "idle";

  const ariaLabel = isRecording
    ? "Stop Recording"
    : mode === "processing"
      ? "Transcribing voice input"
      : mode === "preparing"
        ? "Preparing speech engine"
        : "Start Voice Input";

  return (
    <div className={cn("relative flex flex-col items-center", className)}>
      <div className="relative flex items-center justify-center">
        {/* Listening: live level ring + two slow danger waves */}
        {isRecording && (
          <>
            <LevelRing level={level} size={180} tone="accent" />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-28 w-28 rounded-full border border-danger/30 animate-ring-expand motion-reduce:animate-none"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-28 w-28 rounded-full border border-danger/20 animate-ring-expand-delayed motion-reduce:animate-none"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-24 w-24 rounded-full bg-danger/15 blur-2xl"
            />
          </>
        )}

        {/* Transcribing: one amber sweep, no invented progress */}
        {mode === "processing" && (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-[144px] w-[144px] rounded-full border border-line"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-[144px] w-[144px] rounded-full border border-transparent border-t-accent animate-scan-rotate motion-reduce:animate-none"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-24 w-24 rounded-full bg-accent/10 blur-2xl"
            />
          </>
        )}

        {/* Preparing: quiet dashed ring while the model loads */}
        {mode === "preparing" && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute h-[144px] w-[144px] rounded-full border border-dashed border-line-strong"
          />
        )}

        {/* Idle: a soft warm halo instead of a second control */}
        {isIdle && !disabled && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute h-36 w-36 rounded-full bg-accent/10 blur-3xl"
          />
        )}

        <button
          type="button"
          onClick={onClick}
          disabled={disabled || isBusy}
          data-testid="smart-voice-button"
          aria-label={ariaLabel}
          aria-pressed={isRecording}
          title={ariaLabel}
          className={cn(
            "relative flex h-24 w-24 select-none items-center justify-center rounded-full touch-manipulation xs:h-28 xs:w-28 sm:h-32 sm:w-32",
            "border transition-[transform,background-color,border-color,color] duration-base ease-token-out",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-4 focus-visible:ring-offset-canvas",
            "disabled:pointer-events-none disabled:opacity-55",
            isRecording
              ? "border-transparent bg-danger-solid text-danger-fg shadow-e2 hover:bg-danger-solid/90"
              : isBusy
                ? "border-accent/40 bg-surface text-accent-strong shadow-e1"
                : "border-accent/30 bg-accent-solid text-accent-fg shadow-e2 hover:-translate-y-0.5 hover:bg-accent-solid-hover active:translate-y-0",
          )}
        >
          {isRecording ? (
            <Square aria-hidden="true" className="h-8 w-8 sm:h-9 sm:w-9" />
          ) : isBusy ? (
            <Loader2
              aria-hidden="true"
              className="h-7 w-7 animate-spin text-accent-strong motion-reduce:animate-none"
            />
          ) : (
            <Mic aria-hidden="true" className="h-8 w-8 sm:h-9 sm:w-9" />
          )}
        </button>
      </div>

      <div
        role="status"
        aria-live="polite"
        className="mt-5 flex min-h-[3.25rem] flex-col items-center text-center"
      >
        {isRecording ? (
          <>
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-danger animate-recording-timer-pulse motion-reduce:animate-none"
              />
              <span className="font-mono text-body tabular-nums text-ink">
                {durationLabel}
              </span>
              <span className="text-small text-ink-muted">· tap to stop</span>
            </div>
            <p className={CAPTION}>
              {engineFallback
                ? "Listening through the browser's speech service"
                : "Listening — the level ring follows your voice"}
            </p>
          </>
        ) : mode === "processing" ? (
          <>
            <span className="text-small font-medium text-ink">Transcribing…</span>
            <p className={CAPTION}>
              {engineFallback
                ? "Turning your words into text"
                : "Whisper is turning your voice into text on this device"}
            </p>
          </>
        ) : mode === "preparing" ? (
          <>
            <span className="text-small font-medium text-ink-muted">
              Preparing speech engine
            </span>
            <p className={CAPTION}>Loading the model — the first start can take a moment</p>
          </>
        ) : (
          <>
            <span className="text-small font-medium text-ink">
              {disabled
                ? "The assistant is still replying"
                : engineFallback
                  ? "Tap to speak (Web Speech)"
                  : "Tap to speak"}
            </span>
            <p className={CAPTION}>
              {disabled
                ? "Voice input unlocks when the reply finishes"
                : engineFallback
                  ? "Recognition runs through the browser's speech service"
                  : "Whisper transcribes on this device — audio never leaves it"}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
