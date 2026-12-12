/**
 * Honest storage reporting for the installed model. Nothing here guesses: a
 * browser without the Storage API, a browser that refuses persist(), and a
 * quota it will not disclose all stay null instead of being reported as values.
 */
export interface StorageStatus {
  /** navigator.storage is present, so a persist request can be attempted. */
  supported: boolean;
  persistAvailable: boolean;
  /** null when the browser has no persisted() to ask. */
  persisted: boolean | null;
  /** Bytes, or null when the browser would not disclose them. */
  quota: number | null;
  usage: number | null;
  /** usage / quota in 0..1, or null when either number is missing. */
  usageRatio: number | null;
  estimated: boolean;
}

interface StorageManagerLike {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
  estimate?: () => Promise<{ quota?: number; usage?: number }>;
}

export interface NavigatorLike {
  storage?: StorageManagerLike;
}

export const UNKNOWN_STORAGE: StorageStatus = {
  supported: false,
  persistAvailable: false,
  persisted: null,
  quota: null,
  usage: null,
  usageRatio: null,
  estimated: false,
};

function defaultNavigator(): NavigatorLike | undefined {
  return typeof navigator === "undefined" ? undefined : (navigator as NavigatorLike);
}

export async function readStorageStatus(
  nav: NavigatorLike | undefined = defaultNavigator(),
): Promise<StorageStatus> {
  const storage = nav?.storage;
  if (!storage) return { ...UNKNOWN_STORAGE };

  const status: StorageStatus = {
    supported: true,
    persistAvailable: typeof storage.persist === "function",
    persisted: null,
    quota: null,
    usage: null,
    usageRatio: null,
    estimated: false,
  };

  if (typeof storage.persisted === "function") {
    try {
      status.persisted = await storage.persisted();
    } catch {
      status.persisted = null;
    }
  }

  if (typeof storage.estimate === "function") {
    try {
      const estimate = await storage.estimate();
      const quota = typeof estimate?.quota === "number" ? estimate.quota : null;
      const usage = typeof estimate?.usage === "number" ? estimate.usage : null;
      status.quota = quota;
      status.usage = usage;
      status.usageRatio =
        quota && quota > 0 && usage !== null ? Math.min(usage / quota, 1) : null;
      status.estimated = true;
    } catch {
      // A refused estimate is reported as unknown, not as zero.
    }
  }

  return status;
}

/**
 * Asks the browser to keep the model cache across eviction pressure, then
 * re-reads the status so Settings shows what was actually granted.
 */
export async function requestPersistentStorage(
  nav: NavigatorLike | undefined = defaultNavigator(),
): Promise<StorageStatus> {
  const storage = nav?.storage;
  if (!storage || typeof storage.persist !== "function") {
    return readStorageStatus(nav);
  }
  try {
    await storage.persist();
  } catch {
    // The re-read below reports the real outcome.
  }
  return readStorageStatus(nav);
}
