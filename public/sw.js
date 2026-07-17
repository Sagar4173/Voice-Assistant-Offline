// Service Worker for offline-first voice assistant
const CACHE_NAME = "voice-assistant-v1.0.1";
const STATIC_CACHE = `${CACHE_NAME}-static`;
const DYNAMIC_CACHE = `${CACHE_NAME}-dynamic`;

// Files to cache on install - ensure all critical files are included
// NOTE: Do NOT hardcode _next/static paths — Turbopack generates hashed filenames.
// Those assets are cached dynamically via the fetch handler instead.
const STATIC_FILES = [
  "/",
  "/manifest.json",
  "/workers/stt-worker.js",
  "/workers/tts-worker.js",
  "/workers/llm-worker.js",
  "/icons/icon-192x192.svg",
  "/icons/icon-512x512.svg",
  "/favicon.svg",
  "/vendor/transformers.min.js",
];

// API routes that should not be cached
const NO_CACHE_PATHS = [
  "/api/",
  "/_next/webpack-hmr",
  "/_next/static/chunks/webpack",
  "/__nextjs_original-stack-frame",
];

// Critical files that must be cached for offline functionality
// NOTE: Model files (whisper-base.wasm, tts-model.bin) are placeholders.
// The real Whisper model is downloaded by Transformers.js from HuggingFace.
const CRITICAL_FILES = [
  "/workers/stt-worker.js",
  "/workers/tts-worker.js",
  "/vendor/transformers.min.js",
];

// Install event - cache static assets
self.addEventListener("install", (event) => {
  console.log("Service Worker: Installing v1.0.1");

  event.waitUntil(
    (async () => {
      try {
        const staticCache = await caches.open(STATIC_CACHE);

        console.log("Service Worker: Caching critical files...");

        // Cache critical files first
        for (const file of CRITICAL_FILES) {
          try {
            const response = await fetch(file, {
              cache: "reload",
              headers: {
                "Cache-Control": "no-cache",
              },
            });

            if (response.ok) {
              await staticCache.put(file, response);
              console.log(`Service Worker: Cached critical file ${file}`);
            } else {
              console.warn(
                `Service Worker: Failed to fetch critical file ${file}: ${response.status}`,
              );
            }
          } catch (error) {
            console.error(
              `Service Worker: Error caching critical file ${file}:`,
              error,
            );
          }
        }

        // Cache other static files with error handling
        for (const file of STATIC_FILES) {
          if (!CRITICAL_FILES.includes(file)) {
            try {
              await staticCache.add(file);
              console.log(`Service Worker: Cached ${file}`);
            } catch (error) {
              console.warn(`Service Worker: Failed to cache ${file}:`, error);
            }
          }
        }

        console.log("Service Worker: Static files cached successfully");
      } catch (error) {
        console.error("Service Worker: Install failed", error);
      }
    })(),
  );

  // Force activation of new service worker
  self.skipWaiting();
});

// Activate event - clean up old caches
self.addEventListener("activate", (event) => {
  console.log("Service Worker: Activating");

  event.waitUntil(
    (async () => {
      try {
        const cacheNames = await caches.keys();

        // Delete old caches
        await Promise.all(
          cacheNames
            .filter(
              (name) =>
                name.startsWith("voice-assistant-") && name !== CACHE_NAME,
            )
            .map((name) => {
              console.log(`Service Worker: Deleting old cache ${name}`);
              return caches.delete(name);
            }),
        );

        console.log("Service Worker: Old caches cleaned up");
      } catch (error) {
        console.error("Service Worker: Activation failed", error);
      }
    })(),
  );

  // Take control of all pages
  self.clients.claim();
});

// Fetch event - implement caching strategies
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== "GET") {
    return;
  }

  // Skip chrome-extension and devtools requests
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return;
  }

  // Check if this path should not be cached
  const shouldNotCache = NO_CACHE_PATHS.some((path) =>
    url.pathname.startsWith(path),
  );

  if (shouldNotCache) {
    // Network only for API calls and development files
    event.respondWith(
      fetch(request).catch(() => {
        // If it's an API call and we're offline, return a custom offline response
        if (url.pathname.startsWith("/api/")) {
          return new Response(
            JSON.stringify({
              error: "Offline",
              message: "This request requires an internet connection",
              offline: true,
            }),
            {
              status: 503,
              headers: { "Content-Type": "application/json" },
            },
          );
        }
        throw new Error("Network request failed");
      }),
    );
    return;
  }

  // Strategy selection based on file type
  if (isStaticAsset(url)) {
    // Cache first for static assets
    event.respondWith(cacheFirst(request));
  } else if (isWasmOrModel(url)) {
    // Cache first for WASM/model files (critical for offline functionality)
    event.respondWith(cacheFirst(request));
  } else {
    // Network first for pages
    event.respondWith(networkFirst(request));
  }
});

// Cache first strategy - for static assets
async function cacheFirst(request) {
  try {
    const cached = await caches.match(request);
    if (cached) {
      return cached;
    }

    const response = await fetch(request);

    // Only cache basic same-origin 200 responses (opaque/cors responses can
    // cause Cache.put() to throw a NetworkError)
    if (response.status === 200 && response.type === "basic") {
      const cache = await caches.open(STATIC_CACHE);
      cache.put(request, response.clone());
    }

    return response;
  } catch (error) {
    console.error("Cache first strategy failed:", error);

    // Try to return from cache as fallback
    const cached = await caches.match(request);
    if (cached) {
      return cached;
    }

    throw error;
  }
}

// Network first strategy - for pages
async function networkFirst(request) {
  try {
    const response = await fetch(request);

    // Only cache basic same-origin 200 responses
    if (response.status === 200 && response.type === "basic") {
      const cache = await caches.open(DYNAMIC_CACHE);
      cache.put(request, response.clone());
    }

    return response;
  } catch (error) {
    // Fallback to cache
    const cached = await caches.match(request);
    if (cached) {
      return cached;
    }

    // Return offline page for navigation requests
    if (request.mode === "navigate") {
      const offlineResponse = await caches.match("/");
      if (offlineResponse) {
        return offlineResponse;
      }
    }

    throw error;
  }
}

// Helper functions
function isStaticAsset(url) {
  return (
    url.pathname.includes("/_next/static/") ||
    url.pathname.includes("/static/") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".jpg") ||
    url.pathname.endsWith(".jpeg") ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".ico")
  );
}

function isWasmOrModel(url) {
  return (
    url.pathname.endsWith(".wasm") ||
    url.pathname.endsWith(".bin") ||
    url.pathname.includes("/models/") ||
    url.pathname.includes("/workers/")
  );
}

// Background sync for offline requests (future enhancement)
self.addEventListener("sync", (event) => {
  if (event.tag === "chat-sync") {
    event.waitUntil(syncChatRequests());
  }
});

async function syncChatRequests() {
  try {
    // Read queued requests from localStorage (via Cache API since SW can't access localStorage)
    const cache = await caches.open("offline-queue-v1");
    const queueResponse = await cache.match("queued-requests");

    if (!queueResponse) {
      console.log("Background sync: No queued requests found");
      return;
    }

    const queuedRequests = await queueResponse.json();
    const processedIds = [];

    for (const request of queuedRequests) {
      if (request.type !== "chat") continue;

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request.data),
        });

        if (response.ok) {
          processedIds.push(request.id);
          const result = await response.json();

          // Notify the client about the processed response
          const clients = await self.clients.matchAll();
          clients.forEach((client) => {
            client.postMessage({
              type: "QUEUED_RESPONSE",
              payload: { id: request.id, response: result },
            });
          });
        }
      } catch (err) {
        console.warn(
          "Background sync: Failed to process request:",
          request.id,
          err,
        );
      }
    }

    // Update queue: remove processed requests
    if (processedIds.length > 0) {
      const remaining = queuedRequests.filter(
        (r) => !processedIds.includes(r.id),
      );
      await cache.put(
        "queued-requests",
        new Response(JSON.stringify(remaining)),
      );
      console.log(
        `Background sync: Processed ${processedIds.length} request(s)`,
      );
    }
  } catch (error) {
    console.error("Background sync failed:", error);
  }
}

// Push notification handler (future enhancement)
self.addEventListener("push", (event) => {
  const options = {
    body: event.data ? event.data.text() : "Voice Assistant notification",
    icon: "/icons/icon-192x192.svg",
    badge: "/icons/icon-192x192.svg",
    vibrate: [100, 50, 100],
    data: {
      dateOfArrival: Date.now(),
      primaryKey: 1,
    },
    actions: [
      {
        action: "explore",
        title: "Open App",
        icon: "/icons/icon-192x192.svg",
      },
      {
        action: "close",
        title: "Close",
        icon: "/icons/icon-192x192.svg",
      },
    ],
  };

  event.waitUntil(
    self.registration.showNotification("Voice Assistant", options),
  );
});

// Notification click handler
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  if (event.action === "explore") {
    event.waitUntil(clients.openWindow("/"));
  }
});

// Message handler for communication with main thread
self.addEventListener("message", (event) => {
  const { type, payload } = event.data;

  switch (type) {
    case "SKIP_WAITING":
      self.skipWaiting();
      break;

    case "GET_VERSION":
      event.ports[0].postMessage({ version: CACHE_NAME });
      break;

    case "CLEAR_CACHE":
      clearAllCaches().then(() => {
        event.ports[0].postMessage({ success: true });
      });
      break;

    default:
      console.log("Service Worker: Unknown message type", type);
  }
});

async function clearAllCaches() {
  const cacheNames = await caches.keys();
  await Promise.all(cacheNames.map((name) => caches.delete(name)));
}

// Error handler
self.addEventListener("error", (event) => {
  console.error("Service Worker error:", event.error);
});

// Unhandled rejection handler
self.addEventListener("unhandledrejection", (event) => {
  console.error("Service Worker unhandled rejection:", event.reason);
});

console.log("Service Worker: Registered successfully");
