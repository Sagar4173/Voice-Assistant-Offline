// Service Worker for offline-first voice assistant
const CACHE_NAME = "voice-assistant-v1.0.2";
const STATIC_CACHE = `${CACHE_NAME}-static`;
const DYNAMIC_CACHE = `${CACHE_NAME}-dynamic`;
// Model weights and tokenizer files live in two independent caches, each keyed
// by its own pinned model revision (models/manifest.json). Keying by revision
// means an updated model can never be answered from weights cached for an older
// revision. The two caches are separate, so installing, re-keying or removing
// one model never deletes the other.
// Keep these constants in sync with models/manifest.json — tests/serviceWorkerModels.test.mjs
// and tests/serviceWorkerStt.test.mjs assert they agree.
const MODEL_REVISION = "311454e8";
const STT_MODEL_REVISION = "79fb389f";
const MODEL_CACHE_PREFIX = "voice-assistant-models-";
const STT_MODEL_CACHE_PREFIX = "voice-assistant-stt-models-";
const MODEL_CACHE = `${MODEL_CACHE_PREFIX}${MODEL_REVISION}`;
const STT_MODEL_CACHE = `${STT_MODEL_CACHE_PREFIX}${STT_MODEL_REVISION}`;
const MODEL_CACHES = [MODEL_CACHE, STT_MODEL_CACHE];
// A model request is routed to the cache of the model it belongs to, so one
// model's files are never stored in, or answered from, another model's cache.
const MODEL_ROOTS = [
  { prefix: "/models/xenova/flan-t5-small/", cache: MODEL_CACHE },
  { prefix: "/models/xenova/whisper-tiny.en/", cache: STT_MODEL_CACHE },
];
const FALLBACK_MODEL_CACHE = MODEL_CACHE;

// Files to cache on install - ensure all critical files are included
// NOTE: Do NOT hardcode _next/static paths — Turbopack generates hashed filenames.
// Those assets are cached dynamically via the fetch handler instead.
const STATIC_FILES = [
  "/",
  "/manifest.json",
  "/workers/stt-worker.js",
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
// Model weights are deliberately absent: they are installed into public/models/
// by `npm run models:fetch` and cached on first read by modelCacheFirst. The
// application never downloads weights on its own, and no model is required for
// the app shell to start.
const CRITICAL_FILES = [
  "/workers/stt-worker.js",
  "/workers/llm-worker.js",
  "/vendor/transformers.min.js",
];

// Install event - cache static assets
self.addEventListener("install", (event) => {
  console.log("Service Worker: Installing v1.0.2");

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

  // Don't auto-skip waiting — let the user decide when to update
  // self.skipWaiting() is called via SKIP_WAITING message from the page
});

// Listen for SKIP_WAITING message from the page
self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// Activate event - clean up old caches
self.addEventListener("activate", (event) => {
  console.log("Service Worker: Activating");

  event.waitUntil(
    (async () => {
      try {
        const cacheNames = await caches.keys();

        // Delete old caches, but keep anything still in use: the current
        // versioned caches and both model caches for their pinned revisions
        // (re-downloading ~93 MiB of text weights or ~41 MiB of speech weights
        // after every service-worker update is unacceptable offline). A model
        // cache for any other revision is a stale weight set and is retired
        // here — and only that model's own cache, never the other model's.
        const preserved = new Set([
          CACHE_NAME,
          STATIC_CACHE,
          DYNAMIC_CACHE,
          ...MODEL_CACHES,
        ]);
        await Promise.all(
          cacheNames
            .filter(
              (name) =>
                name.startsWith("voice-assistant-") && !preserved.has(name),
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

  // Skip non-GET requests — pass them through to the network
  if (request.method !== "GET") {
    // Model files are probed with HEAD before loading. Answer that probe from
    // the model's own cache so an installed model is still found while offline,
    // and answer "unavailable" (503) instead of throwing when the network is
    // down, so the worker can tell "not installed" from "could not check".
    if (request.method === "HEAD" && isModelAsset(url)) {
      event.respondWith(modelProbe(request, modelCacheFor(url)));
      return;
    }
    event.respondWith(fetch(request));
    return;
  }

  // Skip chrome-extension and devtools requests
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return;
  }

  // Skip third-party model/CDN/font hosts — their fetch is handled by the
  // Web Worker directly. Intercepting them in the SW causes CSP blocks on
  // cross-origin fetches (Chrome enforces page CSP on SW fetch() calls).
  if (
    url.hostname.endsWith(".hf.co") ||
    url.hostname === "huggingface.co" ||
    url.hostname === "cdn.jsdelivr.net" ||
    url.hostname.endsWith(".jsdelivr.net") ||
    url.hostname === "fonts.googleapis.com" ||
    url.hostname === "fonts.gstatic.com"
  ) {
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
  if (isModelAsset(url)) {
    // Installed model weights: the model's own long-lived cache, survives SW updates
    event.respondWith(modelCacheFirst(request, modelCacheFor(url)));
  } else if (isStaticAsset(url)) {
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

// Which model cache a /models/ request belongs to. Unknown model paths fall
// back to the text-model cache so an unrouted model still gets one durable home
// rather than the app-shell cache.
function modelCacheFor(url) {
  const pathname = url.pathname.toLowerCase();
  const root = MODEL_ROOTS.find((entry) => pathname.startsWith(entry.prefix));
  return root ? root.cache : FALLBACK_MODEL_CACHE;
}

// Model cache first - installed ONNX/tokenizer files, kept in their model's own
// cache so they survive service-worker activation and ordinary cache clearing.
async function modelCacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName || FALLBACK_MODEL_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }

  const response = await fetch(request);
  // A missing model file must not be cached: run models:fetch to install it.
  if (response.status === 200 && response.type === "basic") {
    cache.put(request, response.clone());
  }
  return response;
}

// Model probe - answers a HEAD existence check for a model file without ever
// downloading it. A cached copy answers 200 (with its byte length, so the worker
// can spot a truncated file); otherwise the network decides, with 503 (not 404)
// meaning "could not check" so the worker never mistakes a transient failure for
// a missing installation.
async function modelProbe(request, cacheName) {
  const cache = await caches.open(cacheName || FALLBACK_MODEL_CACHE);
  // Cache matching ignores the method, so a cached GET answers a HEAD probe.
  const cached = await cache.match(request, { ignoreMethod: true });
  if (cached) {
    const headers = { "X-Model-Probe": "cache" };
    const length = cached.headers && cached.headers.get("Content-Length");
    if (length) headers["Content-Length"] = length;
    return new Response(null, { status: 200, headers });
  }

  try {
    return await fetch(request);
  } catch {
    return new Response(null, { status: 503, statusText: "Model probe unavailable" });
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
    url.pathname.endsWith(".ico") ||
    url.pathname.endsWith(".woff2") ||
    url.pathname.endsWith(".woff") ||
    url.pathname.endsWith(".ttf") ||
    url.pathname.endsWith(".eot") ||
    url.pathname.endsWith(".mp3") ||
    url.pathname.endsWith(".wav") ||
    url.pathname.endsWith(".ogg")
  );
}

// Installed model files (ONNX weights, tokenizer, config) served from /models/.
// They get their own long-lived cache instead of the everyday static cache.
function isModelAsset(url) {
  return url.pathname.startsWith("/models/");
}

function isWasmOrModel(url) {
  return (
    url.pathname.endsWith(".wasm") ||
    url.pathname.endsWith(".bin") ||
    isModelAsset(url) ||
    url.pathname.includes("/workers/")
  );
}

// Background sync for offline requests — processing is handled client-side
// via the "online" event listener in _app.tsx, which calls processOfflineQueue().
// The client-side approach is more reliable because the offline queue uses localStorage
// (not available in ServiceWorker scope) for persistence.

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
      event.waitUntil(
        clearAllCaches(payload?.includeModels === true).then(() => {
          event.ports[0].postMessage({ success: true });
        }),
      );
      break;

    default:
      console.log("Service Worker: Unknown message type", type);
  }
});

// Ordinary cache clearing keeps both installed models by default; pass
// includeModels to drop the weights too (they must then be re-installed).
async function clearAllCaches(includeModels = false) {
  const preserved = new Set(includeModels ? [] : MODEL_CACHES);
  const cacheNames = await caches.keys();
  await Promise.all(
    cacheNames.filter((name) => !preserved.has(name)).map((name) => caches.delete(name)),
  );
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
