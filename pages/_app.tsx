import type { AppProps } from "next/app";
import { useEffect, useState } from "react";
import "@/styles/globals.css";
import { processOfflineQueue } from "@/utils/offlineQueue";
import { NotificationProvider } from "@/components/NotificationSystem";

export default function App({ Component, pageProps }: AppProps) {
  const [updateAvailable, setUpdateAvailable] = useState(false);

  useEffect(() => {
    // Register service worker
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js")
        .then((registration) => {

          // Detect waiting service worker
          if (registration.waiting) {
            setUpdateAvailable(true);
          }

          registration.addEventListener("updatefound", () => {
            const installing = registration.installing;
            if (installing) {
              installing.addEventListener("statechange", () => {
                if (installing.state === "installed" && navigator.serviceWorker.controller) {
                  setUpdateAvailable(true);
                }
              });
            }
          });
        })
        .catch((error) => {
          console.error("Service Worker registration failed:", error);
        });
    }

    // Remove immediate reload — let user choose when to update
    // navigator.serviceWorker.addEventListener("controllerchange", ...) removed

    // Listen for app install prompt
    const handleInstallPrompt = (e: Event) => {
      e.preventDefault();
      (window as any).installPrompt = e;
    };
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);

    // Handle offline queue processing when coming back online
    const handleOnline = () => {
      console.log("Device came back online, processing offline queue...");
      processOfflineQueue().catch((error) => {
        console.error("Failed to process offline queue:", error);
      });
    };

    const handleOffline = () => {
      console.log("Device went offline, queueing mode activated");
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
      delete (window as any).installPrompt;
    };
  }, []);

  return (
    <NotificationProvider>
      {updateAvailable && (
        <div className="fixed top-0 left-0 right-0 z-50 flex items-center justify-center gap-4 px-4 py-3 bg-neon-blue/20 backdrop-blur-xl border-b border-neon-blue/30">
          <span className="text-sm text-white">A new version is available.</span>
          <button
            onClick={() => {
              if ("serviceWorker" in navigator) {
                navigator.serviceWorker.ready.then((reg) => {
                  reg.waiting?.postMessage({ type: "SKIP_WAITING" });
                });
              }
              window.location.reload();
            }}
            className="px-4 py-1.5 text-sm font-medium text-white bg-neon-blue rounded-lg hover:bg-neon-blue/80 transition-colors"
          >
            Update
          </button>
          <button
            onClick={() => setUpdateAvailable(false)}
            className="px-3 py-1.5 text-sm text-gray-400 hover:text-white transition-colors"
          >
            Dismiss
          </button>
        </div>
      )}
      <Component {...pageProps} />
    </NotificationProvider>
  );
}
