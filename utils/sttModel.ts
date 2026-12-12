/**
 * Installed speech-model state, as the browser can actually observe it.
 *
 * The Whisper weights are installed by `npm run models:fetch -- --tier stt-lite`
 * into public/models/, then cached by the service worker in a cache keyed by the
 * pinned revision (public/sw.js). Nothing here downloads anything: it reports
 * what is cached, and can delete only the speech-model caches.
 */
export const STT_TIER = "stt-lite";
export const STT_MODEL_ID = "Xenova/whisper-tiny.en";
export const STT_MODEL_REVISION = "79fb389fc764e7c395bd330e9531d9d32ada7049";
// First 8 characters of the pinned revision: the cache key shared with public/sw.js.
export const STT_CACHE_REVISION = STT_MODEL_REVISION.slice(0, 8);
export const STT_MODEL_CACHE_PREFIX = "voice-assistant-stt-models-";
export const STT_MODEL_CACHE = `${STT_MODEL_CACHE_PREFIX}${STT_CACHE_REVISION}`;
export const STT_INSTALL_COMMAND = "npm run models:fetch -- --tier stt-lite";
export const STT_VERIFY_COMMAND = "npm run models:verify:stt";

export interface SttCacheUsage {
  cacheName: string;
  entries: number;
  /** Sum of declared Content-Length values; null when no entry declares one. */
  bytes: number | null;
  /** True for a cache keyed by a different revision than the pinned one. */
  stale: boolean;
}

export interface SttRemoval {
  removedCaches: string[];
  bytes: number | null;
}

interface CacheLike {
  keys(): Promise<Request[]>;
  match(request: Request | string): Promise<Response | undefined>;
}

export interface CacheStorageLike {
  keys(): Promise<string[]>;
  open(name: string): Promise<CacheLike>;
  delete(name: string): Promise<boolean>;
}

function cacheStorage(provided?: CacheStorageLike | null): CacheStorageLike | null {
  if (provided !== undefined) return provided;
  if (typeof caches === "undefined") return null;
  return caches as unknown as CacheStorageLike;
}

function isSttCache(name: string): boolean {
  return name.startsWith(STT_MODEL_CACHE_PREFIX);
}

/** Usage of every speech-model cache on this device, current revision first. */
export async function readSttModelUsage(provided?: CacheStorageLike | null): Promise<SttCacheUsage[]> {
  const store = cacheStorage(provided);
  if (!store) return [];

  const names = (await store.keys()).filter(isSttCache);
  const rows: SttCacheUsage[] = [];

  for (const cacheName of names) {
    let entries = 0;
    let bytes: number | null = null;
    try {
      const cache = await store.open(cacheName);
      const requests = await cache.keys();
      entries = requests.length;
      for (const request of requests) {
        const response = await cache.match(request);
        const header = response?.headers?.get("content-length");
        const length = header ? Number(header) : NaN;
        if (Number.isFinite(length) && length >= 0) bytes = (bytes ?? 0) + length;
      }
    } catch {
      // A cache that cannot be read is reported as empty rather than failing
      // the whole panel; the entry count is what the caller shows.
    }
    rows.push({ cacheName, entries, bytes, stale: cacheName !== STT_MODEL_CACHE });
  }

  return rows.sort((a, b) => Number(a.stale) - Number(b.stale) || a.cacheName.localeCompare(b.cacheName));
}

/**
 * Deletes every speech-model cache — current revision and any stale ones — and
 * nothing else. The app shell, the page caches and the text-generation model
 * have different prefixes and are left untouched.
 */
export async function removeSttModel(provided?: CacheStorageLike | null): Promise<SttRemoval> {
  const rows = await readSttModelUsage(provided);
  const store = cacheStorage(provided);
  if (!store) return { removedCaches: [], bytes: null };

  const removedCaches: string[] = [];
  for (const row of rows) {
    try {
      if (await store.delete(row.cacheName)) removedCaches.push(row.cacheName);
    } catch {
      // Keep going: one stuck cache must not block removing the rest.
    }
  }

  const total = rows.reduce<number | null>((sum, row) => {
    if (row.bytes === null) return sum;
    return (sum ?? 0) + row.bytes;
  }, null);

  return { removedCaches, bytes: total };
}

/**
 * What to tell the user about a failed model load. Codes come from
 * public/workers/stt-worker.js; anything unrecognised is described generically
 * so an internal code never reaches the screen.
 */
export function describeSttModelFailure(code?: string | null, fallback?: string): string {
  switch (code) {
    case "MODEL_NOT_INSTALLED":
      return `The speech model is not installed. Run \`${STT_INSTALL_COMMAND}\`, then retry.`;
    case "MODEL_CORRUPT":
      return `The installed speech model is incomplete. Repair it with \`${STT_INSTALL_COMMAND} --force\`, then retry.`;
    case "MODEL_PROBE_FAILED":
      return `The speech model could not be checked (the device appears offline and no copy is cached). Run \`${STT_VERIFY_COMMAND}\` to check the installation, then retry.`;
    case "MODEL_LOAD_FAILED":
      return "The speech model failed to load. Retry, or repair the installation and retry.";
    default:
      return fallback || "The speech model could not be loaded.";
  }
}
