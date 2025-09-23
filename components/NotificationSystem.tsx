// Premium Notification System for Enhanced UX
import React, {
  createContext,
  useContext,
  useCallback,
  useState,
  useRef,
} from "react";
import { CheckCircle, AlertCircle, XCircle, Info, X } from "lucide-react";
import { audioFeedback } from "@/utils/audioFeedback";

interface Notification {
  id: string;
  type: "success" | "error" | "warning" | "info";
  title: string;
  message: string;
  duration?: number;
  persistent?: boolean;
  actionText?: string;
  onAction?: () => void;
}

interface NotificationContextType {
  notifications: Notification[];
  showNotification: (notification: Omit<Notification, "id">) => string;
  removeNotification: (id: string) => void;
  clearAll: () => void;
}

const NotificationContext = createContext<NotificationContextType | null>(null);

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error(
      "useNotifications must be used within NotificationProvider"
    );
  }
  return context;
}

export function NotificationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const timeoutRefs = useRef<Map<string, NodeJS.Timeout>>(new Map());

  const removeNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    const timeout = timeoutRefs.current.get(id);
    if (timeout) {
      clearTimeout(timeout);
      timeoutRefs.current.delete(id);
    }
  }, []);

  const showNotification = useCallback(
    (notification: Omit<Notification, "id">) => {
      const id = Math.random().toString(36).substring(2);
      const fullNotification: Notification = {
        ...notification,
        id,
        duration:
          notification.duration ?? (notification.persistent ? undefined : 5000),
      };

      // Play appropriate sound (non-blocking)
      switch (notification.type) {
        case "success":
          audioFeedback.playSuccess().catch(console.error);
          break;
        case "error":
          audioFeedback.playError().catch(console.error);
          break;
        case "warning":
        case "info":
          audioFeedback.playNotification().catch(console.error);
          break;
      }

      setNotifications((prev) => [...prev, fullNotification]);

      // Auto-remove after duration
      if (fullNotification.duration && !fullNotification.persistent) {
        const timeout = setTimeout(() => {
          removeNotification(id);
        }, fullNotification.duration);
        timeoutRefs.current.set(id, timeout);
      }

      return id;
    },
    [removeNotification]
  );

  const clearAll = useCallback(() => {
    timeoutRefs.current.forEach((timeout) => clearTimeout(timeout));
    timeoutRefs.current.clear();
    setNotifications([]);
  }, []);

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        showNotification,
        removeNotification,
        clearAll,
      }}
    >
      {children}
      <NotificationContainer
        notifications={notifications}
        onRemove={removeNotification}
      />
    </NotificationContext.Provider>
  );
}

interface NotificationContainerProps {
  notifications: Notification[];
  onRemove: (id: string) => void;
}

function NotificationContainer({
  notifications,
  onRemove,
}: NotificationContainerProps) {
  const getIcon = (type: Notification["type"]) => {
    switch (type) {
      case "success":
        return <CheckCircle className="w-5 h-5" />;
      case "error":
        return <XCircle className="w-5 h-5" />;
      case "warning":
        return <AlertCircle className="w-5 h-5" />;
      case "info":
        return <Info className="w-5 h-5" />;
    }
  };

  const getColorClasses = (type: Notification["type"]) => {
    switch (type) {
      case "success":
        return "bg-green-500/90 border-green-400 text-white";
      case "error":
        return "bg-red-500/90 border-red-400 text-white";
      case "warning":
        return "bg-yellow-500/90 border-yellow-400 text-white";
      case "info":
        return "bg-blue-500/90 border-blue-400 text-white";
    }
  };

  return (
    <div className="fixed top-4 right-4 z-50 space-y-3 max-w-sm">
      {notifications.map((notification) => (
        <div
          key={notification.id}
          className={`
            premium-notification rounded-lg p-4 shadow-lg border backdrop-blur-sm
            transform transition-all duration-300 ease-in-out
            ${getColorClasses(notification.type)}
          `}
          role="alert"
          aria-live="polite"
        >
          <div className="flex items-start space-x-3">
            <div className="flex-shrink-0">{getIcon(notification.type)}</div>

            <div className="flex-1 min-w-0">
              <h4 className="text-sm font-semibold">{notification.title}</h4>
              <p className="text-sm opacity-90 mt-1">{notification.message}</p>

              {notification.actionText && notification.onAction && (
                <button
                  onClick={notification.onAction}
                  className="mt-2 text-sm underline hover:no-underline opacity-90 hover:opacity-100 transition-opacity"
                >
                  {notification.actionText}
                </button>
              )}
            </div>

            <button
              onClick={() => onRemove(notification.id)}
              className="flex-shrink-0 p-1 rounded-full hover:bg-white/20 transition-colors"
              aria-label="Close notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// Convenience hooks for common notification types
export function useQuickNotifications() {
  const { showNotification } = useNotifications();

  return {
    success: (
      title: string,
      message: string,
      options?: Partial<Notification>
    ) => showNotification({ type: "success", title, message, ...options }),

    error: (title: string, message: string, options?: Partial<Notification>) =>
      showNotification({
        type: "error",
        title,
        message,
        persistent: true,
        ...options,
      }),

    warning: (
      title: string,
      message: string,
      options?: Partial<Notification>
    ) => showNotification({ type: "warning", title, message, ...options }),

    info: (title: string, message: string, options?: Partial<Notification>) =>
      showNotification({ type: "info", title, message, ...options }),

    // Specialized notifications
    microphoneGranted: () =>
      showNotification({
        type: "success",
        title: "Microphone Access Granted",
        message: "You can now use voice recording features.",
        duration: 3000,
      }),

    recordingStarted: () =>
      showNotification({
        type: "info",
        title: "Recording Started",
        message: "Speak clearly into your microphone.",
        duration: 2000,
      }),

    recordingComplete: () =>
      showNotification({
        type: "success",
        title: "Recording Complete",
        message: "Processing your audio...",
        duration: 2000,
      }),

    networkError: () =>
      showNotification({
        type: "warning",
        title: "Connection Issue",
        message:
          "Your request has been queued and will be processed when connection is restored.",
        persistent: true,
        actionText: "Retry Now",
        onAction: () => window.location.reload(),
      }),

    offlineMode: () =>
      showNotification({
        type: "info",
        title: "Offline Mode",
        message: "You are currently offline. Some features may be limited.",
        duration: 4000,
      }),

    backOnline: () =>
      showNotification({
        type: "success",
        title: "Back Online",
        message: "Connection restored. Processing queued requests...",
        duration: 3000,
      }),
  };
}
