import React from "react";
import { cn } from "@/components/ui/cn";
import { LEVEL_BAR_COUNT, barScale, normalizeAudioLevel } from "@/utils/voiceLevel";

export interface LevelRingProps {
  /** RMS level from the capture hook, 0..1. */
  level: number;
  /** Outer diameter in px (includes the ring). */
  size?: number;
  tone?: "accent" | "danger";
  barCount?: number;
  className?: string;
}

/**
 * The one memorable moment: a ring of bars that only moves while the
 * microphone is genuinely receiving sound. Purely decorative — the state is
 * announced in text by the control's live region.
 */
export function LevelRing({
  level,
  size = 176,
  tone = "accent",
  barCount = LEVEL_BAR_COUNT,
  className,
}: LevelRingProps) {
  const normalized = normalizeAudioLevel(level);
  const radius = size / 2 - 10;
  const step = 360 / barCount;

  return (
    <div
      aria-hidden="true"
      data-level={normalized.toFixed(2)}
      className={cn(
        "pointer-events-none absolute inset-0 flex items-center justify-center",
        tone === "danger" ? "text-danger" : "text-accent",
        className,
      )}
    >
      <div className="relative" style={{ width: size, height: size }}>
        {Array.from({ length: barCount }, (_, index) => (
          <span
            key={index}
            className="absolute left-1/2 top-1/2"
            style={{ transform: `rotate(${index * step}deg) translateY(-${radius}px)` }}
          >
            <span
              className="level-bar block h-2.5 w-[2.5px] rounded-chip bg-current"
              style={{
                transform: `scaleY(${barScale(index, barCount, normalized).toFixed(3)})`,
                opacity: 0.45 + 0.55 * normalized,
              }}
            />
          </span>
        ))}
      </div>
    </div>
  );
}
