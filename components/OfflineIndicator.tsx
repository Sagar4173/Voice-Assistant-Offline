import React from "react";
import { Wifi, WifiOff, Clock, AlertCircle, MessageSquare } from "lucide-react";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import { getQueueStatus } from "@/utils/offlineQueue";
import ClientOnly from "./ClientOnly";
import SafeTime from "./SafeTime";

interface OfflineIndicatorProps {
  className?: string;
  showDetails?: boolean;
}

export default function OfflineIndicator({
  className = "",
  showDetails = false,
}: OfflineIndicatorProps) {
  const { status, hasQueuedOperations, timeSinceOnline } = useOfflineStatus();

  // Get queue status from the new offline queue system
  const queueStatus = getQueueStatus();

  // Format time since last online
  const formatTimeSinceOnline = (ms: number): string => {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);

    if (hours > 0) {
      return `${hours}h ${minutes % 60}m ago`;
    } else if (minutes > 0) {
      return `${minutes}m ${seconds % 60}s ago`;
    } else {
      return `${seconds}s ago`;
    }
  };

  // Simple indicator version
  if (!showDetails) {
    return (
      <ClientOnly
        fallback={
          <div className={`flex items-center space-x-2 ${className}`}>
            <div className="flex items-center space-x-1 px-2 py-1 rounded-full text-xs font-medium bg-dark-800 text-gray-400 border border-dark-600/50">
              <div className="w-3 h-3 bg-gray-500 rounded-full"></div>
              <span>Checking...</span>
            </div>
          </div>
        }
      >
        <div className={`flex items-center space-x-2 ${className}`}>
          <div
            className={`flex items-center space-x-1 px-2 py-1 rounded-full text-xs font-medium border backdrop-blur-sm ${
              status.isOnline
                ? "bg-neon-green/10 text-neon-green border-neon-green/30"
                : "bg-red-500/10 text-red-400 border-red-500/30"
            }`}
          >
            {status.isOnline ? (
              <Wifi className="w-3 h-3" />
            ) : (
              <WifiOff className="w-3 h-3" />
            )}
            <span>{status.isOnline ? "Network: online" : "Network: offline"}</span>
          </div>

          {hasQueuedOperations && (
            <div className="bg-amber-500/10 text-amber-300 px-2 py-1 rounded-full text-xs font-medium border border-amber-500/30">
              {status.queuedRequests} queued
            </div>
          )}
        </div>
      </ClientOnly>
    );
  }

  // Detailed card version
  return (
    <div className={`card ${className}`}>
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center space-x-2">
          {status.isOnline ? (
            <Wifi className="w-5 h-5 text-green-600" />
          ) : (
            <WifiOff className="w-5 h-5 text-red-600" />
          )}
          <h3 className="text-lg font-medium text-gray-900">
            Connection Status
          </h3>
        </div>

        <div
          className={`px-3 py-1 rounded-full text-sm font-medium border backdrop-blur-sm ${
            status.isOnline
              ? "bg-neon-green/10 text-neon-green border-neon-green/30"
              : "bg-red-500/10 text-red-400 border-red-500/30"
          }`}
        >
          {status.isOnline ? "Connected" : "Disconnected"}
        </div>
      </div>

      {/* Connection Details */}
      <div className="space-y-3">
        {status.isOnline ? (
          <div className="flex items-center space-x-2 text-green-600">
            <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></div>
            <span className="text-sm">Connected to the internet</span>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center space-x-2 text-red-600">
              <div className="w-2 h-2 bg-red-500 rounded-full"></div>
              <span className="text-sm">No internet connection</span>
            </div>

            <div className="flex items-center space-x-2 text-gray-500 text-xs">
              <Clock className="w-3 h-3" />
              <span>Last online: {formatTimeSinceOnline(timeSinceOnline)}</span>
            </div>
          </div>
        )}

        {/* Queued Operations - Enhanced with new queue system */}
        {(hasQueuedOperations || queueStatus.size > 0) && (
          <div className="mt-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
            <div className="flex items-center space-x-2 text-amber-300 mb-2">
              <MessageSquare className="w-4 h-4" />
              <span className="text-sm font-medium">Pending Operations</span>
            </div>

            <div className="text-xs text-amber-400 space-y-1">
              <div>
                Legacy queue: {status.queuedRequests} operation
                {status.queuedRequests !== 1 ? "s" : ""}
              </div>
              <div>
                New queue: {queueStatus.size} request
                {queueStatus.size !== 1 ? "s" : ""} waiting
              </div>
              {status.isOnline && (
                <span className="block mt-1 font-medium">
                  Processing automatically...
                </span>
              )}
              {!status.isOnline && (
                <span className="block mt-1 text-yellow-600">
                  Will sync when connection restored
                </span>
              )}
            </div>
          </div>
        )}

        {/* Offline Capabilities */}
        {!status.isOnline && (
          <div className="mt-4 p-3 bg-neon-blue/10 border border-neon-blue/30 rounded-lg">
            <div className="text-sm text-neon-blue mb-2 font-medium">
              Offline Mode Active
            </div>
            <div className="text-xs text-neon-blue/80 space-y-1">
              <div>✓ Voice recording works offline</div>
              <div>✓ Speech-to-text processing available</div>
              <div>✓ Text-to-speech synthesis available</div>
              <div>⚠ AI responses require internet connection</div>
            </div>
          </div>
        )}

        {/* Status Timeline */}
        <div className="mt-4 pt-4 border-t">
          <div className="text-xs text-gray-500 space-y-1">
            <div className="flex justify-between">
              <span>Current Status:</span>
              <span
                className={status.isOnline ? "text-green-600" : "text-red-600"}
              >
                {status.isOnline ? "Online" : "Offline"}
              </span>
            </div>

            <div className="flex justify-between">
              <span>Last Online:</span>
              <span className="text-gray-700">
                <ClientOnly fallback="--:--">
                  <SafeTime timestamp={status.lastOnline} />
                </ClientOnly>
              </span>
            </div>

            {hasQueuedOperations && (
              <div className="flex justify-between">
                <span>Queued Requests:</span>
                <span className="text-yellow-600 font-medium">
                  {status.queuedRequests}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Reconnection Help */}
      {!status.isOnline && (
        <div className="mt-4 pt-4 border-t">
          <div className="text-xs text-gray-500">
            <strong>Troubleshooting:</strong>
            <ul className="mt-1 space-y-1 ml-4 list-disc">
              <li>Check your internet connection</li>
              <li>Try refreshing the page</li>
              <li>Disable VPN if enabled</li>
              <li>Check firewall settings</li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
