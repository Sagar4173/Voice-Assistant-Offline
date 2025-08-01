import React from "react";
import { Activity, Zap, Clock, TrendingUp } from "lucide-react";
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
    if (latency <= threshold * 0.7) return "text-neon-green";
    if (latency <= threshold) return "text-neon-yellow";
    return "text-red-400";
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
        <div className="animate-pulse space-y-2 sm:space-y-3">
          {[...Array(4)].map((_, i) => (
            <div
              key={i}
              className="flex justify-between items-center py-2 px-3 bg-dark-800/40 backdrop-blur-sm rounded-xl border border-dark-600/30"
            >
              <div className="h-3 sm:h-4 bg-dark-700 rounded w-20 sm:w-24"></div>
              <div className="h-3 sm:h-4 bg-dark-700 rounded w-12 sm:w-16"></div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!metrics) {
    return (
      <div className={`text-center py-6 sm:py-8 ${className}`}>
        <Zap className="w-8 h-8 sm:w-12 sm:h-12 mx-auto mb-2 text-gray-500" />
        <p className="text-sm sm:text-base text-gray-400">
          No performance data available
        </p>
        <p className="text-xs sm:text-sm mt-1 text-gray-500">
          Start a voice interaction to see metrics
        </p>
      </div>
    );
  }

  return (
    <div className={`space-y-3 sm:space-y-4 ${className}`}>
      {/* Header */}
      <div className="flex items-center justify-between mb-3 sm:mb-4">
        <div className="text-xs sm:text-sm text-gray-400">
          <span>Latest • </span>
          <ClientOnly fallback="--:--">
            <SafeTime timestamp={metrics.timestamp} />
          </ClientOnly>
        </div>
      </div>

      {/* Current Metrics */}
      <div className="space-y-2 sm:space-y-3 mb-4 sm:mb-6">
        <div className="flex justify-between items-center py-2 px-3 bg-dark-800/40 backdrop-blur-sm rounded-xl transition-all duration-200 hover:bg-dark-700/40 border border-dark-600/30">
          <div className="flex items-center space-x-2">
            <div className="w-2 h-2 bg-neon-blue rounded-full"></div>
            <span className="text-xs sm:text-sm font-medium text-gray-300">
              Speech-to-Text
            </span>
          </div>
          <span
            className={`text-xs sm:text-sm font-medium ${getPerformanceColor(
              metrics.sttLatency,
              targets.stt
            )}`}
          >
            {formatLatency(metrics.sttLatency)}
          </span>
        </div>

        <div className="flex justify-between items-center py-2 px-3 bg-dark-800/40 backdrop-blur-sm rounded-xl transition-all duration-200 hover:bg-dark-700/40 border border-dark-600/30">
          <div className="flex items-center space-x-2">
            <div className="w-2 h-2 bg-neon-green rounded-full"></div>
            <span className="text-xs sm:text-sm font-medium text-gray-300">
              API Call
            </span>
          </div>
          <span
            className={`text-xs sm:text-sm font-medium ${getPerformanceColor(
              metrics.apiCallLatency,
              targets.api
            )}`}
          >
            {formatLatency(metrics.apiCallLatency)}
          </span>
        </div>

        <div className="flex justify-between items-center py-2 px-3 bg-dark-800/40 backdrop-blur-sm rounded-xl transition-all duration-200 hover:bg-dark-700/40 border border-dark-600/30">
          <div className="flex items-center space-x-2">
            <div className="w-2 h-2 bg-neon-purple rounded-full"></div>
            <span className="text-xs sm:text-sm font-medium text-gray-300">
              Text-to-Speech
            </span>
          </div>
          <span
            className={`text-xs sm:text-sm font-medium ${getPerformanceColor(
              metrics.ttsLatency,
              targets.tts
            )}`}
          >
            {formatLatency(metrics.ttsLatency)}
          </span>
        </div>

        <div className="flex justify-between items-center py-2 px-3 bg-dark-800/40 backdrop-blur-sm rounded-xl border border-neon-blue/30 pt-3">
          <div className="flex items-center space-x-2">
            <Clock className="w-3 h-3 sm:w-4 sm:h-4 text-gray-500" />
            <span className="text-xs sm:text-sm font-semibold text-white">
              Total Time
            </span>
          </div>
          <span
            className={`text-xs sm:text-sm font-semibold ${getPerformanceColor(
              metrics.totalLatency,
              targets.total
            )}`}
          >
            {formatLatency(metrics.totalLatency)}
          </span>
        </div>
      </div>

      {/* Average Metrics (if available) */}
      {averageMetrics && (
        <div className="border-t border-dark-600/30 pt-3 sm:pt-4">
          <div className="flex items-center space-x-2 mb-2 sm:mb-3">
            <TrendingUp className="w-3 h-3 sm:w-4 sm:h-4 text-gray-400" />
            <span className="text-xs sm:text-sm font-medium text-gray-400">
              Average (Last 10)
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:gap-3 text-xs">
            <div className="text-center p-2 bg-dark-800/60 backdrop-blur-sm rounded border border-dark-600/30">
              <div className="text-gray-500 text-xs">STT Avg</div>
              <div
                className={`font-medium text-xs sm:text-sm ${getPerformanceColor(
                  averageMetrics.sttLatency,
                  targets.stt
                )}`}
              >
                {formatLatency(averageMetrics.sttLatency)}
              </div>
            </div>

            <div className="text-center p-2 bg-dark-800/60 backdrop-blur-sm rounded border border-dark-600/30">
              <div className="text-gray-500 text-xs">API Avg</div>
              <div
                className={`font-medium text-xs sm:text-sm ${getPerformanceColor(
                  averageMetrics.apiCallLatency,
                  targets.api
                )}`}
              >
                {formatLatency(averageMetrics.apiCallLatency)}
              </div>
            </div>

            <div className="text-center p-2 bg-dark-800/60 backdrop-blur-sm rounded border border-dark-600/30">
              <div className="text-gray-500 text-xs">TTS Avg</div>
              <div
                className={`font-medium text-xs sm:text-sm ${getPerformanceColor(
                  averageMetrics.ttsLatency,
                  targets.tts
                )}`}
              >
                {formatLatency(averageMetrics.ttsLatency)}
              </div>
            </div>

            <div className="text-center p-2 bg-dark-800/60 backdrop-blur-sm rounded border border-dark-600/30">
              <div className="text-gray-500 text-xs">Total Avg</div>
              <div
                className={`font-medium text-xs sm:text-sm ${getPerformanceColor(
                  averageMetrics.totalLatency,
                  targets.total
                )}`}
              >
                {formatLatency(averageMetrics.totalLatency)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Performance Indicators */}
      <div className="mt-3 sm:mt-4 pt-3 sm:pt-4 border-t border-dark-600/30">
        <div className="flex flex-col xs:flex-row xs:items-center justify-between text-xs gap-2">
          <div className="flex items-center space-x-3 sm:space-x-4">
            <div className="flex items-center space-x-1">
              <div className="w-2 h-2 bg-neon-green rounded-full"></div>
              <span className="text-gray-500">Good</span>
            </div>
            <div className="flex items-center space-x-1">
              <div className="w-2 h-2 bg-neon-yellow rounded-full"></div>
              <span className="text-gray-500">OK</span>
            </div>
            <div className="flex items-center space-x-1">
              <div className="w-2 h-2 bg-red-500 rounded-full"></div>
              <span className="text-gray-500">Slow</span>
            </div>
          </div>

          {/* Overall Performance Status */}
          <div className="flex items-center space-x-1">
            <span className="text-gray-500">Status:</span>
            <span
              className={`font-medium text-xs sm:text-sm ${getPerformanceColor(
                metrics.totalLatency,
                targets.total
              )}`}
            >
              {metrics.totalLatency <= targets.total * 0.7
                ? "Excellent"
                : metrics.totalLatency <= targets.total
                ? "Good"
                : "Needs Improvement"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
