import type { AppProps } from "next/app";
import { useEffect } from "react";
import "@/styles/globals.css";
import { processOfflineQueue } from "@/utils/offlineQueue";
import { NotificationProvider } from "@/components/NotificationSystem";

export default function App({ Component, pageProps }: AppProps) {
  useEffect(() => {
    // Apply theme from preferences
    try {
      const stored = localStorage.getItem("voice-assistant-preferences");
      if (stored) {
        const { theme } = JSON.parse(stored);
        document.documentElement.setAttribute("data-theme", theme || "neon-dark");
      } else {
        document.documentElement.setAttribute("data-theme", "neon-dark");
      }
    } catch {
      document.documentElement.setAttribute("data-theme", "neon-dark");
    }

    // Register service worker
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js")
        .then((registration) => {
          console.log("Service Worker registered:", registration);

          // Check for updates periodically
          setInterval(() => {
            registration.update();
          }, 60000); // Check every minute
        })
        .catch((error) => {
          console.error("Service Worker registration failed:", error);
        });
    }

    // Handle service worker updates
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        window.location.reload();
      });
    }

    // Listen for app install prompt
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      // Store the event for later use
      (window as any).installPrompt = e;
    });

    // Handle offline queue processing when coming back online
    const handleOnline = () => {
      console.log("Device came back online, processing offline queue...");
      processOfflineQueue().catch((error) => {
        console.error("Failed to process offline queue:", error);
      });

      // Dispatch custom event for components
      window.dispatchEvent(new CustomEvent("processOfflineQueue"));
    };

    const handleOffline = () => {
      console.log("Device went offline, queueing mode activated");
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    // NOTE: Do NOT auto-process the queue on every page load.
    // Queue processing is handled by the "online" event listener above,
    // which fires when the device transitions from offline to online.
    // Auto-processing on load causes 429 rate-limit errors when old
    // requests are replayed immediately against the API.

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  return (
    <NotificationProvider>
      <Component {...pageProps} />
    </NotificationProvider>
  );
}
