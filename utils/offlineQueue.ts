// Offline Queue Implementation for Voice Assistant
// Handles queuing and processing of requests when offline

export interface QueuedRequest {
  id: string;
  type: "chat" | "tts" | "stt" | "custom";
  data: any;
  timestamp: number;
  retryCount?: number;
  maxRetries?: number;
}

export interface OfflineQueueOptions {
  maxQueueSize?: number;
  maxRetries?: number;
  retryDelay?: number;
  storageKey?: string;
}

export class OfflineQueue {
  private queue: QueuedRequest[] = [];
  private processing = false;
  private options: Required<OfflineQueueOptions>;
  private retryTimeoutId: ReturnType<typeof setTimeout> | null = null;

  constructor(options: OfflineQueueOptions = {}) {
    this.options = {
      maxQueueSize: options.maxQueueSize ?? 100,
      maxRetries: options.maxRetries ?? 3,
      retryDelay: options.retryDelay ?? 5000,
      storageKey: options.storageKey ?? "voice-assistant-offline-queue",
    };

    // Load existing queue from localStorage
    this.loadFromStorage();

    // Expire stale queue entries older than 1 hour — they likely have outdated
    // conversation context and will just waste API quota.
    const ONE_HOUR = 60 * 60 * 1000;
    const now = Date.now();
    const beforeLen = this.queue.length;
    this.queue = this.queue.filter((r) => now - r.timestamp < ONE_HOUR);
    if (this.queue.length < beforeLen) {
      console.log(
        `Offline Queue: Expired ${beforeLen - this.queue.length} stale request(s)`,
      );
      this.saveToStorage();
    }

    // NOTE: Do NOT auto-listen for 'online' here.  Queue processing is
    // orchestrated by _app.tsx's handleOnline listener to avoid multiple
    // independent replay triggers that hammer the API and cause 429s.
  }

  // Add request to queue
  enqueue(type: QueuedRequest["type"], data: any, maxRetries?: number): string {
    const request: QueuedRequest = {
      id: this.generateId(),
      type,
      data,
      timestamp: Date.now(),
      retryCount: 0,
      maxRetries: maxRetries ?? this.options.maxRetries,
    };

    // Remove oldest requests if queue is full
    if (this.queue.length >= this.options.maxQueueSize) {
      this.queue.shift(); // Remove oldest
    }

    this.queue.push(request);
    this.saveToStorage();

    console.log(`Offline Queue: Added ${type} request (ID: ${request.id})`);
    return request.id;
  }

  // Remove request from queue
  dequeue(id: string): boolean {
    const initialLength = this.queue.length;
    this.queue = this.queue.filter((req) => req.id !== id);

    if (this.queue.length < initialLength) {
      this.saveToStorage();
      console.log(`Offline Queue: Removed request (ID: ${id})`);
      return true;
    }

    return false;
  }

  // Get all queued requests
  getQueue(): QueuedRequest[] {
    return [...this.queue];
  }

  // Get queue size
  size(): number {
    return this.queue.length;
  }

  // Clear all queued requests
  clear(): void {
    this.queue = [];
    this.saveToStorage();
    console.log("Offline Queue: Cleared all requests");
  }

  // Process queue when back online
  async processQueue(): Promise<void> {
    if (this.processing || this.queue.length === 0) {
      return;
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      console.log("Offline Queue: Still offline, skipping queue processing");
      return;
    }

    this.processing = true;
    console.log(
      `Offline Queue: Processing ${this.queue.length} queued requests`,
    );

    const requestsToProcess = [...this.queue];

    for (const request of requestsToProcess) {
      try {
        const success = await this.processRequest(request);

        if (success) {
          this.dequeue(request.id);
        } else {
          // Increment retry count
          request.retryCount = (request.retryCount ?? 0) + 1;

          // Remove if max retries reached
          if (
            request.retryCount >=
            (request.maxRetries ?? this.options.maxRetries)
          ) {
            console.warn(
              `Offline Queue: Max retries reached for request ${request.id}, removing from queue`,
            );
            this.dequeue(request.id);
          }
        }
      } catch (error) {
        console.error(
          `Offline Queue: Error processing request ${request.id}:`,
          error,
        );
        request.retryCount = (request.retryCount ?? 0) + 1;

        if (
          request.retryCount >= (request.maxRetries ?? this.options.maxRetries)
        ) {
          this.dequeue(request.id);
        }
      }

      // Add delay between requests to avoid overwhelming the server
      if (this.queue.length > 0) {
        await this.delay(1000);
      }
    }

    this.processing = false;
    this.saveToStorage();

    // Dispatch event for UI updates
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("offline-queue-processed", {
          detail: {
            processedCount: requestsToProcess.length - this.queue.length,
          },
        }),
      );
    }
  }

  // Process individual request (override this method for custom processing)
  private async processRequest(request: QueuedRequest): Promise<boolean> {
    try {
      console.log(`Processing queued ${request.type} request:`, request.id);

      switch (request.type) {
        case "chat":
          return await this.processChatRequest(request);
        case "tts":
          return await this.processTTSRequest(request);
        // STT is not supported in offline queue — browser speech recognition
        // requires an active user gesture and network, so it always fails.
        // We skip it here to avoid wasting retries.
        default:
          console.warn(`Unknown request type: ${request.type}`);
          return false;
      }
    } catch (error) {
      console.error(`Failed to process request ${request.id}:`, error);
      return false;
    }
  }

  // Process chat requests
  private async processChatRequest(request: QueuedRequest): Promise<boolean> {
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(request.data),
        signal: AbortSignal.timeout(30000),
      });

      if (response.ok) {
        const result = await response.json();

        // Dispatch event with response for UI handling
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("queued-chat-response", {
              detail: {
                requestId: request.id,
                response: result,
                originalData: request.data,
              },
            }),
          );
        }

        return true;
      }

      // On 429, stop processing the rest of the queue to avoid hammering the API
      if (response.status === 429) {
        console.warn(
          `Offline Queue: Rate limited (429) for request ${request.id}, will retry later`,
        );
        // Don't set processing=false — let the main loop finish naturally.
        // The outer processQueue will re-process remaining items.
        this.retryTimeoutId = setTimeout(() => this.processQueue(), 30000);
        return false;
      }

      return false;
    } catch (error) {
      console.error("Failed to process chat request:", error);
      return false;
    }
  }

  private async processTTSRequest(request: QueuedRequest): Promise<boolean> {
    try {
      const { text } = request.data || {};
      if (!text || typeof text !== "string") return false;

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        return new Promise((resolve) => {
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.onend = () => resolve(true);
          utterance.onerror = () => resolve(false);
          window.speechSynthesis.speak(utterance);
        });
      }
      return false;
    } catch {
      return false;
    }
  }

  private async processSTTRequest(request: QueuedRequest): Promise<boolean> {
    try {
      if (!request.data?.audioData) return false;

      if (typeof window !== "undefined") {
        const SpeechRecognition =
          (window as any).SpeechRecognition ||
          (window as any).webkitSpeechRecognition;
        if (!SpeechRecognition) return false;

        const recognition = new SpeechRecognition();
        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.lang = "en-US";

        let hasResult = false;
        return new Promise((resolve) => {
          recognition.onresult = (event: any) => {
            hasResult = true;
            const transcript = event.results[0][0].transcript;
            if (transcript && typeof window !== "undefined") {
              window.dispatchEvent(
                new CustomEvent("queued-stt-response", {
                  detail: { text: transcript, requestId: request.id },
                }),
              );
            }
            resolve(true);
          };
          recognition.onerror = () => {
            resolve(hasResult);
          };
          recognition.onend = () => {
            if (!hasResult) resolve(false);
          };

          try {
            recognition.start();
          } catch {
            resolve(false);
          }
        });
      }
      return false;
    } catch {
      return false;
    }
  }

  // Generate unique ID
  private generateId(): string {
    return `req_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  }

  // Delay helper
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // Handle offline event
  private onOffline(): void {
    console.log("Offline Queue: Device went offline");
  }

  // Save queue to localStorage (debounced)
  private saveTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private saveToStorage(): void {
    if (this.saveTimeoutId) clearTimeout(this.saveTimeoutId);
    this.saveTimeoutId = setTimeout(() => {
      this.saveTimeoutId = null;
      if (typeof localStorage !== "undefined") {
        try {
          localStorage.setItem(
            this.options.storageKey,
            JSON.stringify(this.queue),
          );
        } catch (error) {
          console.error("Failed to save offline queue to storage:", error);
        }
      }
    }, 2000);
  }

  // Load queue from localStorage
  private loadFromStorage(): void {
    if (typeof localStorage !== "undefined") {
      try {
        const stored = localStorage.getItem(this.options.storageKey);
        if (stored) {
          this.queue = JSON.parse(stored);
          console.log(
            `Offline Queue: Loaded ${this.queue.length} requests from storage`,
          );
        }
      } catch (error) {
        console.error("Failed to load offline queue from storage:", error);
        this.queue = [];
      }
    }
  }

  // Dispose — cancel pending retry, save timeout, and clear queue
  dispose(): void {
    if (this.retryTimeoutId) {
      clearTimeout(this.retryTimeoutId);
      this.retryTimeoutId = null;
    }
    if (this.saveTimeoutId) {
      clearTimeout(this.saveTimeoutId);
      this.saveTimeoutId = null;
    }
    this.queue = [];
    this.processing = false;
  }
}

// Global offline queue instance
export const offlineQueue = new OfflineQueue({
  maxQueueSize: 50,
  maxRetries: 3,
  retryDelay: 5000,
});

// Helper functions for common operations
export const queueChatRequest = (
  message: string,
  conversationHistory: any[],
) => {
  return offlineQueue.enqueue("chat", {
    message,
    conversationHistory,
  });
};

export const processOfflineQueue = async () => {
  return offlineQueue.processQueue();
};

export const getQueueStatus = () => ({
  size: offlineQueue.size(),
  queue: offlineQueue.getQueue(),
});

export const clearOfflineQueue = () => {
  offlineQueue.clear();
};
