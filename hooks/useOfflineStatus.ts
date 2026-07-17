import { useState, useEffect, useCallback, useRef } from "react";
import { OfflineStatus } from "@/types";

export function useOfflineStatus() {
  const [status, setStatus] = useState<OfflineStatus>({
    isOnline: true, // Default to true during SSR
    lastOnline: 0, // Use 0 instead of Date.now() to prevent hydration mismatch
    queuedRequests: 0,
  });

  const [queuedOperations, setQueuedOperations] = useState<
    Array<{
      id: string;
      type: string;
      data: any;
      timestamp: number;
    }>
  >([]);

  const initializedRef = useRef(false);

  // Update online status
  const updateOnlineStatus = useCallback(() => {
    if (typeof navigator !== "undefined") {
      const isOnline = navigator.onLine;
      setStatus((prev) => ({
        ...prev,
        isOnline,
        lastOnline: isOnline ? Date.now() : prev.lastOnline,
      }));
    }
  }, []); // Empty dependency array since it only uses navigator.onLine

  // Add operation to queue
  const queueOperation = useCallback((type: string, data: any) => {
    const operation = {
      id: Math.random().toString(36).substring(2),
      type,
      data,
      timestamp: Date.now(),
    };

    setQueuedOperations((prev) => [...prev, operation]);
    setStatus((prev) => ({
      ...prev,
      queuedRequests: prev.queuedRequests + 1,
    }));

    return operation.id;
  }, []);

  // Remove operation from queue
  const removeFromQueue = useCallback((id: string) => {
    setQueuedOperations((prev) => prev.filter((op) => op.id !== id));
    setStatus((prev) => ({
      ...prev,
      queuedRequests: Math.max(0, prev.queuedRequests - 1),
    }));
  }, []);

  // Clear all queued operations
  const clearQueue = useCallback(() => {
    setQueuedOperations([]);
    setStatus((prev) => ({
      ...prev,
      queuedRequests: 0,
    }));
  }, []);

  // Process queued operations when back online
  const processQueue = useCallback(
    async (
      processor: (operation: { type: string; data: any }) => Promise<boolean>
    ) => {
      if (!status.isOnline || queuedOperations.length === 0) {
        return;
      }

      const operations = [...queuedOperations];

      for (const operation of operations) {
        try {
          const success = await processor(operation);
          if (success) {
            removeFromQueue(operation.id);
          }
        } catch (error) {
          console.error("Error processing queued operation:", error);
        }
      }
    },
    [status.isOnline, queuedOperations, removeFromQueue]
  );

  // Set up event listeners
  useEffect(() => {
    if (typeof window === "undefined") return;

    window.addEventListener("online", updateOnlineStatus);
    window.addEventListener("offline", updateOnlineStatus);

    // Initial status check
    updateOnlineStatus();

    return () => {
      window.removeEventListener("online", updateOnlineStatus);
      window.removeEventListener("offline", updateOnlineStatus);
    };
  }, [updateOnlineStatus]);

  // Initialize lastOnline timestamp after hydration (separate effect to avoid circular dependency)
  useEffect(() => {
    if (typeof window !== "undefined" && !initializedRef.current) {
      initializedRef.current = true;
      setStatus((prev) => ({
        ...prev,
        lastOnline: Date.now(),
      }));
    }
  }, []); // Only run once after mount

  // Auto-process queue when coming back online
  useEffect(() => {
    if (status.isOnline && queuedOperations.length > 0) {
      // Dispatch custom event for components to handle queue processing
      window.dispatchEvent(new CustomEvent("processOfflineQueue"));
    }
  }, [status.isOnline, queuedOperations.length]);

  return {
    // Status
    status,
    queuedOperations,

    // Actions
    queueOperation,
    removeFromQueue,
    clearQueue,
    processQueue,
    updateOnlineStatus,

    // Computed values
    isOnline: status.isOnline,
    hasQueuedOperations: queuedOperations.length > 0,
    // eslint-disable-next-line react-hooks/purity
    timeSinceOnline: status.lastOnline === 0 ? Infinity : Date.now() - status.lastOnline,
  };
}
