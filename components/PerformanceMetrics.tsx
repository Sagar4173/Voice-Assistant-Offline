import React from "react";
import { Zap, Clock, TrendingUp } from "lucide-react";
import { PerformanceMetrics } from "@/types";
import ClientOnly from "./ClientOnly";
import SafeTime from "./SafeTime";

interface PerformanceMetricsProps {
  metrics: PerformanceMetrics | null;
  averageMetrics?: PerformanceMetrics | null;
  isLoading?: boolean;
  className?: string;
}

export default function PerformanceMetricsComponent({
  metrics,
  averageMetrics,
  isLoading = false,
  className = "",
}: PerformanceMetricsProps) {
  // Format latency for display
  const formatLatency = (latency: number): string => {
    return `${latency.toFixed(0)}ms`;
  };

  // Get performance color based on latency
  const getPerformanceColor = (latency: number, threshold: number): string => {
    if (latency <= threshold * 0.7) return "text-success";
    if (latency <= threshold) return "text-warning";
    return "text-danger";
  };

  // Performance targets
  const targets = {
    stt: 500,
    api: 400,
    tts: 300,
    total: 1200,
  };

  if (isLoading) {
    return (
      <div className={`space-y-3 ${className}`}>
        <div className="animate-pulse space-y-2 motion-reduce:animate-none sm:space-y-3">
          {[...Array(4)].map((_, i) => (
            <div
              key={i}
              className="flex items-center justify-between rounded-control border border-line bg-surface-sunken px-3 py-2"
            >
              <div className="h-3 w-20 rounded-xs bg-line sm:h-4 sm:w-24" />
              <div className="h-3 w-12 rounded-xs bg-line sm:h-4 sm:w-16" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!metrics) {
    return (
      <div className={`px-2 py-8 text-center ${className}`}>
        <Zap
          aria-hidden="true"
          className="mx-auto mb-2 h-8 w-8 text-ink-subtle sm:h-10 sm:w-10"
        />
        <p className="text-small text-ink-muted">No performance data yet</p>
        <p className="mt-1 text-micro text-ink-subtle">
          Start a voice interaction to see timings
        </p>
      </div>
    );
  }

  const rowClass =
    "flex items-center justify-between rounded-control border border-line bg-surface-sunken px-3 py-2";

  return (
    <div className={`space-y-3 sm:space-y-4 ${className}`}>
      {/* Header */}
      <div className="mb-1 flex items-center justify-between">
        <div className="text-micro text-ink-subtle">
          <span>Latest · </span>
          <ClientOnly fallback="--:--">
            <SafeTime timestamp={metrics.timestamp} />
          </ClientOnly>
        </div>
      </div>

      {/* Current Metrics */}
      <div className="space-y-2">
        <div className={rowClass}>
          <div className="flex items-center gap-2">
            <div className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
            <span className="text-small text-ink-muted">Speech-to-Text</span>
          </div>
          <span
            className={`text-small font-medium tabular-nums ${getPerformanceColor(
              metrics.sttLatency,
              targets.stt,
            )}`}
          >
            {formatLatency(metrics.sttLatency)}
          </span>
        </div>

        <div className={rowClass}>
          <div className="flex items-center gap-2">
            <div className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
            <span className="text-small text-ink-muted">Model reply</span>
          </div>
          <span
            className={`text-small font-medium tabular-nums ${getPerformanceColor(
              metrics.apiCallLatency,
              targets.api,
            )}`}
          >
            {formatLatency(metrics.apiCallLatency)}
          </span>
        </div>

        <div className={rowClass}>
          <div className="flex items-center gap-2">
            <div
              className="h-2 w-2 rounded-full bg-line-strong"
              aria-hidden="true"
            />
            <span className="text-small text-ink-muted">Text-to-Speech</span>
          </div>
          <span
            className={`text-small font-medium tabular-nums ${getPerformanceColor(
              metrics.ttsLatency,
              targets.tts,
            )}`}
          >
            {formatLatency(metrics.ttsLatency)}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-control border border-accent/40 bg-accent-soft px-3 py-2">
          <div className="flex items-center gap-2">
            <Clock
              aria-hidden="true"
              className="h-3.5 w-3.5 text-ink-subtle"
            />
            <span className="text-small font-semibold text-ink">Total</span>
          </div>
          <span
            className={`text-small font-semibold tabular-nums ${getPerformanceColor(
              metrics.totalLatency,
              targets.total,
            )}`}
          >
            {formatLatency(metrics.totalLatency)}
          </span>
        </div>
      </div>

      {/* Average Metrics (if available) */}
      {averageMetrics && (
        <div className="border-t border-line pt-3">
          <div className="mb-2 flex items-center gap-2">
            <TrendingUp
              aria-hidden="true"
              className="h-3.5 w-3.5 text-ink-subtle"
            />
            <span className="text-micro font-medium uppercase tracking-wide text-ink-subtle">
              Average of last 10
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-micro">
            {[
              { label: "STT avg", value: averageMetrics.sttLatency, target: targets.stt },
              {
                label: "Model avg",
                value: averageMetrics.apiCallLatency,
                target: targets.api,
              },
              { label: "TTS avg", value: averageMetrics.ttsLatency, target: targets.tts },
              {
                label: "Total avg",
                value: averageMetrics.totalLatency,
                target: targets.total,
              },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-control border border-line bg-surface-sunken p-2 text-center"
              >
                <div className="text-ink-subtle">{item.label}</div>
                <div
                  className={`mt-0.5 text-small font-medium tabular-nums ${getPerformanceColor(
                    item.value,
                    item.target,
                  )}`}
                >
                  {formatLatency(item.value)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Performance Indicators */}
      <div className="border-t border-line pt-3">
        <div className="flex flex-col justify-between gap-2 text-micro xs:flex-row xs:items-center">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-success"
              />
              <span className="text-ink-subtle">On target</span>
            </span>
            <span className="flex items-center gap-1">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-warning"
              />
              <span className="text-ink-subtle">Borderline</span>
            </span>
            <span className="flex items-center gap-1">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-danger"
              />
              <span className="text-ink-subtle">Slow</span>
            </span>
          </div>

          {/* Overall Performance Status */}
          <div className="flex items-center gap-1">
            <span className="text-ink-subtle">Status:</span>
            <span
              className={`font-medium ${getPerformanceColor(
                metrics.totalLatency,
                targets.total,
              )}`}
            >
              {metrics.totalLatency <= targets.total * 0.7
                ? "Excellent"
                : metrics.totalLatency <= targets.total
                  ? "Good"
                  : "Needs improvement"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
