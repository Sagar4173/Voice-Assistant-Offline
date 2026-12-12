// Model file controls for Settings: remove the installed weights, and report
// honestly whether this browser is keeping them and how much space they use.
// Two models are managed here and each is removed on its own: the text model
// (flan-t5-small, owned by useLocalLLM) and the speech model (whisper-tiny.en).
import React, { useEffect, useState } from "react";
import type { useLocalLLM } from "@/hooks/useLocalLLM";
import {
  readStorageStatus,
  requestPersistentStorage,
  UNKNOWN_STORAGE,
  type StorageStatus,
} from "@/utils/modelStorage";
import {
  describeSttModelFailure,
  readSttModelUsage,
  removeSttModel,
  STT_INSTALL_COMMAND,
  STT_MODEL_ID,
  type SttCacheUsage,
} from "@/utils/sttModel";

type LocalLLM = ReturnType<typeof useLocalLLM>;

export interface SttModelControls {
  status: "idle" | "loading" | "downloading" | "ready" | "fallback" | "error";
  progress: number;
  code?: string | null;
  error?: string;
  /** Re-initialize the speech model in the existing worker. */
  retry: () => void | Promise<void>;
  /** Called after the speech caches are deleted, so the page can reset its worker. */
  onRemoved: () => void | Promise<void>;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) return "unknown";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

function persistenceLabel(status: StorageStatus): string {
  if (!status.supported) return "Storage API unavailable in this browser";
  if (status.persisted === true) return "Kept on this device";
  if (status.persisted === false) return "Not kept — the browser may evict it";
  return "Persistence state unknown";
}

function sttStatusLabel(stt: SttModelControls): string {
  switch (stt.status) {
    case "ready":
      return "Loaded";
    case "loading":
      return stt.progress > 0 && stt.progress < 1
        ? `Loading ${Math.round(stt.progress * 100)}%`
        : "Loading…";
    case "downloading":
      return "Loading…";
    case "fallback":
      return "Not available — using browser speech";
    case "error":
      return "Failed to load";
    default:
      return "Not loaded";
  }
}

function cacheSummary(rows: SttCacheUsage[]): string {
  if (rows.length === 0) return "No speech-model files cached on this device.";
  const entries = rows.reduce((sum, row) => sum + row.entries, 0);
  const bytes = rows.reduce<number | null>((sum, row) => {
    if (row.bytes === null) return sum;
    return (sum ?? 0) + row.bytes;
  }, null);
  const size = bytes === null ? "" : ` · ${formatBytes(bytes)}`;
  return `${entries} file${entries === 1 ? "" : "s"} cached${size}`;
}

export function ModelManagerPanel({ llm, stt }: { llm: LocalLLM; stt?: SttModelControls }) {
  const [storage, setStorage] = useState<StorageStatus>(UNKNOWN_STORAGE);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const [sttUsage, setSttUsage] = useState<SttCacheUsage[]>([]);
  const [sttRemoving, setSttRemoving] = useState(false);
  const [sttConfirmRemove, setSttConfirmRemove] = useState(false);
  const [sttNotice, setSttNotice] = useState<string | null>(null);
  const [sttRemoveError, setSttRemoveError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const status = await readStorageStatus();
      if (active) setStorage(status);
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const usage = await readSttModelUsage();
      if (active) setSttUsage(usage);
    })();
    return () => {
      active = false;
    };
  }, [stt?.status]);

  const busy = llm.state.status === "loading" || llm.state.status === "initializing";
  const sttBusy = stt?.status === "loading" || stt?.status === "downloading";

  const keepOnDevice = async () => {
    setAsking(true);
    try {
      setStorage(await requestPersistentStorage());
    } finally {
      setAsking(false);
    }
  };

  const remove = async () => {
    setRemoving(true);
    setRemoveError(null);
    setNotice(null);
    try {
      const { removedCaches } = await llm.removeModel();
      setNotice(
        removedCaches.length > 0
          ? "Local model files removed from this device."
          : "No model files were stored on this device.",
      );
      setConfirmRemove(false);
      setStorage(await readStorageStatus());
    } catch (error) {
      setRemoveError(error instanceof Error ? error.message : String(error));
    } finally {
      setRemoving(false);
    }
  };

  const removeSpeech = async () => {
    setSttRemoving(true);
    setSttRemoveError(null);
    setSttNotice(null);
    try {
      const { removedCaches } = await removeSttModel();
      setSttNotice(
        removedCaches.length > 0
          ? "Speech model files removed. The app and the text model are untouched."
          : "No speech-model files were cached on this device.",
      );
      setSttConfirmRemove(false);
      setSttUsage(await readSttModelUsage());
      // The worker still holds the loaded pipeline; let the page drop it and
      // re-initialize, which re-runs the install check against the empty cache.
      await stt?.onRemoved();
    } catch (error) {
      setSttRemoveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSttRemoving(false);
    }
  };

  return (
    <>
      <div className="p-4 rounded-xl bg-dark-800/50 border border-dark-600/50">
        <div className="flex items-center justify-between mb-3">
          <h4 className="font-medium text-white">Model files</h4>
          <span className="text-xs text-gray-500">{persistenceLabel(storage)}</span>
        </div>

        <p className="text-sm text-gray-400">
          {storage.estimated
            ? `${formatBytes(storage.usage)} of ${formatBytes(storage.quota)} of device storage used.`
            : "Device storage size is unavailable in this browser."}
        </p>
        {storage.usageRatio !== null && (
          <div className="w-full bg-dark-700 rounded-full h-1.5 mt-2">
            <div
              className="h-1.5 rounded-full bg-neon-blue transition-all duration-300"
              style={{ width: `${Math.max(1, Math.round(storage.usageRatio * 100))}%` }}
            />
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          {confirmRemove ? (
            <>
              <button
                onClick={() => void remove()}
                disabled={removing || busy}
                className="text-xs bg-red-500/10 text-red-400 px-3 py-1.5 rounded-lg hover:bg-red-500/20 transition-colors border border-red-500/30 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {removing ? "Removing…" : "Confirm remove"}
              </button>
              <button
                onClick={() => setConfirmRemove(false)}
                disabled={removing}
                className="text-xs bg-white/5 text-gray-400 px-3 py-1.5 rounded-lg hover:bg-white/10 transition-colors border border-white/10 disabled:opacity-50"
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              onClick={() => {
                setConfirmRemove(true);
                setNotice(null);
                setRemoveError(null);
              }}
              disabled={busy || removing}
              className="text-xs bg-white/5 text-gray-300 px-3 py-1.5 rounded-lg hover:bg-white/10 transition-colors border border-white/10 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Remove model
            </button>
          )}
          {storage.persistAvailable && storage.persisted !== true && (
            <button
              onClick={() => void keepOnDevice()}
              disabled={asking}
              className="text-xs bg-neon-green/10 text-neon-green px-3 py-1.5 rounded-lg hover:bg-neon-green/20 transition-colors border border-neon-green/30 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {asking ? "Asking…" : "Keep model on this device"}
            </button>
          )}
        </div>

        {confirmRemove && !removing && (
          <p className="mt-2 text-xs text-gray-500">
            Deletes only the downloaded model files. The app itself keeps working offline.
          </p>
        )}
        {notice && <p className="mt-2 text-xs text-neon-green">{notice}</p>}
        {removeError && <p className="mt-2 text-xs text-red-400">{removeError}</p>}
      </div>

      {stt && (
        <div className="p-4 rounded-xl bg-dark-800/50 border border-dark-600/50">
          <div className="flex items-center justify-between mb-3 gap-3">
            <h4 className="font-medium text-white">Speech model</h4>
            <span className="text-xs text-gray-500 shrink-0">{sttStatusLabel(stt)}</span>
          </div>

          <p className="text-sm text-gray-400">
            {STT_MODEL_ID} — English only, runs on this device.
          </p>
          <p className="text-xs text-gray-500 mt-1">{cacheSummary(sttUsage)}</p>

          {(stt.status === "error" || stt.status === "fallback" || stt.code) && (
            <p className="mt-2 text-xs text-amber-400">
              {describeSttModelFailure(stt.code, stt.error)}
            </p>
          )}

          {stt.status !== "ready" && (
            <p className="mt-2 text-xs text-gray-500">
              Install it once with <code className="text-gray-300">{STT_INSTALL_COMMAND}</code>.
              The first install needs internet; recognition afterwards runs offline.
            </p>
          )}

          {sttBusy && (
            <div className="w-full bg-dark-700 rounded-full h-1.5 mt-3">
              <div
                className="h-1.5 rounded-full bg-neon-blue transition-all duration-300"
                style={{ width: `${Math.max(1, Math.round((stt.progress || 0) * 100))}%` }}
              />
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={() => {
                setSttNotice(null);
                setSttRemoveError(null);
                void stt.retry();
              }}
              disabled={sttBusy}
              className="text-xs bg-white/5 text-gray-300 px-3 py-1.5 rounded-lg hover:bg-white/10 transition-colors border border-white/10 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {sttBusy ? "Loading…" : stt.status === "ready" ? "Reload model" : "Retry load"}
            </button>
            {sttConfirmRemove ? (
              <>
                <button
                  onClick={() => void removeSpeech()}
                  disabled={sttRemoving}
                  className="text-xs bg-red-500/10 text-red-400 px-3 py-1.5 rounded-lg hover:bg-red-500/20 transition-colors border border-red-500/30 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {sttRemoving ? "Removing…" : "Confirm remove"}
                </button>
                <button
                  onClick={() => setSttConfirmRemove(false)}
                  disabled={sttRemoving}
                  className="text-xs bg-white/5 text-gray-400 px-3 py-1.5 rounded-lg hover:bg-white/10 transition-colors border border-white/10 disabled:opacity-50"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                onClick={() => {
                  setSttConfirmRemove(true);
                  setSttNotice(null);
                  setSttRemoveError(null);
                }}
                disabled={sttRemoving || sttBusy}
                className="text-xs bg-white/5 text-gray-300 px-3 py-1.5 rounded-lg hover:bg-white/10 transition-colors border border-white/10 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Remove speech model
              </button>
            )}
          </div>

          {sttConfirmRemove && !sttRemoving && (
            <p className="mt-2 text-xs text-gray-500">
              Deletes the cached speech files only. The app and the text model stay installed.
            </p>
          )}
          {sttNotice && <p className="mt-2 text-xs text-neon-green">{sttNotice}</p>}
          {sttRemoveError && <p className="mt-2 text-xs text-red-400">{sttRemoveError}</p>}
        </div>
      )}
    </>
  );
}
