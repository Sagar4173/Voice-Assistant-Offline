// Advanced Error Recovery & Smart Retry System
export interface ErrorRecoveryOptions {
  maxRetries: number;
  backoffMultiplier: number;
  initialDelay: number;
  smartRetry: boolean;
  userGuidance: boolean;
}

export interface RecoveryStrategy {
  errorType: string;
  canRecover: boolean;
  recovery: () => Promise<boolean>;
  userMessage: string;
  actionText?: string;
  preventFutureErrors?: () => void;
}

export class SmartErrorRecovery {
  private retryCount: Map<string, number> = new Map();
  private lastErrorTime: Map<string, number> = new Map();
  private recoveryStrategies: Map<string, RecoveryStrategy> = new Map();

  constructor() {
    this.setupRecoveryStrategies();
  }

  private setupRecoveryStrategies() {
    // Microphone permission recovery
    this.recoveryStrategies.set("microphone-permission", {
      errorType: "microphone-permission",
      canRecover: true,
      recovery: async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
          });
          stream.getTracks().forEach((track) => track.stop());
          return true;
        } catch {
          return false;
        }
      },
      userMessage:
        'Microphone access is required. Click "Allow" when your browser asks for permission.',
      actionText: "Try Again",
      preventFutureErrors: () => {
        // Store that permission was granted
        localStorage.setItem("microphone-permission-granted", "true");
      },
    });

    // Network connectivity recovery
    this.recoveryStrategies.set("network-error", {
      errorType: "network-error",
      canRecover: true,
      recovery: async () => {
        try {
          const response = await fetch("/api/health", {
            method: "HEAD",
            signal: AbortSignal.timeout(5000),
          });
          return response.ok;
        } catch {
          return false;
        }
      },
      userMessage: "Connection lost. Checking connectivity...",
      actionText: "Retry Connection",
    });

    // Audio device recovery
    this.recoveryStrategies.set("audio-device-error", {
      errorType: "audio-device-error",
      canRecover: true,
      recovery: async () => {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const audioInputs = devices.filter(
            (device) => device.kind === "audioinput"
          );
          return audioInputs.length > 0;
        } catch {
          return false;
        }
      },
      userMessage:
        "Audio device issue detected. Checking available microphones...",
      actionText: "Refresh Devices",
      preventFutureErrors: () => {
        // Monitor device changes
        navigator.mediaDevices.addEventListener("devicechange", () => {
          console.log("Audio devices changed");
        });
      },
    });

    // Browser compatibility recovery
    this.recoveryStrategies.set("browser-compatibility", {
      errorType: "browser-compatibility",
      canRecover: false,
      recovery: async () => false,
      userMessage:
        "Your browser doesn't support this feature. Try using Chrome, Edge, or Safari for the best experience.",
      actionText: "Learn More",
    });

    // API timeout recovery
    this.recoveryStrategies.set("api-timeout", {
      errorType: "api-timeout",
      canRecover: true,
      recovery: async () => {
        // Exponential backoff
        const retryCount = this.getRetryCount("api-timeout");
        const delay = Math.min(1000 * Math.pow(2, retryCount), 10000);
        await new Promise((resolve) => setTimeout(resolve, delay));
        return true;
      },
      userMessage:
        "Server is taking longer than usual. Retrying with optimized settings...",
      actionText: "Retry Now",
    });
  }

  async handleError(
    error: Error,
    errorType: string,
    options: Partial<ErrorRecoveryOptions> = {}
  ): Promise<{
    canRecover: boolean;
    userMessage: string;
    actionText?: string;
    recovery?: () => Promise<boolean>;
  }> {
    const defaults: ErrorRecoveryOptions = {
      maxRetries: 3,
      backoffMultiplier: 2,
      initialDelay: 1000,
      smartRetry: true,
      userGuidance: true,
    };

    const config = { ...defaults, ...options };
    const strategy = this.recoveryStrategies.get(errorType);

    if (!strategy) {
      return {
        canRecover: false,
        userMessage: `Unexpected error: ${error.message}`,
        actionText: "Try Again",
      };
    }

    const retryCount = this.getRetryCount(errorType);

    // Check if we've exceeded retry limit
    if (retryCount >= config.maxRetries) {
      this.resetRetryCount(errorType);
      return {
        canRecover: false,
        userMessage: `${strategy.userMessage} Please try again later or contact support.`,
        actionText: "Reset",
      };
    }

    // Increment retry count
    this.incrementRetryCount(errorType);

    // Apply smart retry logic
    if (config.smartRetry) {
      const timeSinceLastError =
        Date.now() - (this.lastErrorTime.get(errorType) || 0);
      if (timeSinceLastError < config.initialDelay) {
        await new Promise((resolve) =>
          setTimeout(resolve, config.initialDelay - timeSinceLastError)
        );
      }
    }

    this.lastErrorTime.set(errorType, Date.now());

    return {
      canRecover: strategy.canRecover,
      userMessage: strategy.userMessage,
      actionText: strategy.actionText,
      recovery: strategy.recovery,
    };
  }

  private getRetryCount(errorType: string): number {
    return this.retryCount.get(errorType) || 0;
  }

  private incrementRetryCount(errorType: string): void {
    const current = this.getRetryCount(errorType);
    this.retryCount.set(errorType, current + 1);
  }

  private resetRetryCount(errorType: string): void {
    this.retryCount.delete(errorType);
  }

  // Get user-friendly error classification
  classifyError(error: Error): string {
    const message = error.message.toLowerCase();

    if (message.includes("permission") || message.includes("not-allowed")) {
      return "microphone-permission";
    }

    if (message.includes("network") || message.includes("fetch")) {
      return "network-error";
    }

    if (
      message.includes("audio") ||
      message.includes("microphone") ||
      message.includes("device")
    ) {
      return "audio-device-error";
    }

    if (message.includes("not supported") || message.includes("unavailable")) {
      return "browser-compatibility";
    }

    if (message.includes("timeout") || message.includes("slow")) {
      return "api-timeout";
    }

    return "unknown-error";
  }

  // Reset all retry counts (for manual reset)
  resetAll(): void {
    this.retryCount.clear();
    this.lastErrorTime.clear();
  }
}

export const smartErrorRecovery = new SmartErrorRecovery();
