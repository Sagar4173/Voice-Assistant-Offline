import React from "react";
import { ArrowRight, Cpu, Mic, Settings as SettingsIcon, Waves } from "lucide-react";
import ClientOnly from "@/components/ClientOnly";
import SmartVoiceInput from "@/components/SmartVoiceInput";
import { Button } from "@/components/ui/Button";
import { StatusDot } from "@/components/ui/StatusDot";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { cn } from "@/components/ui/cn";
import type { StatusTone } from "@/components/ui/StatusDot";
import type { LocalModelView, NetworkView, SpeechEngineView } from "@/components/conversation/StatusRow";

export interface WelcomeScreenProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  engine: SpeechEngineView;
  network: NetworkView;
  model: LocalModelView;
  offlineLabel: string;
  offlineDetail?: string;
  workersReady: boolean;
  workerError?: string | null;
  sttDownloadProgress?: number | null;
  onDismissError: () => void;
  onRetryModel?: () => void;
  onOpenSettings: () => void;
  isProcessing: boolean;
  isSpeaking: boolean;
  onVoiceTranscript: (text: string) => void;
  onVoiceError: (message: string) => void;
  processAudio: (audio: Float32Array, sampleRate?: number) => Promise<string>;
  sttStatus: string;
  sttError?: string | null;
}

function engineTone(engine: SpeechEngineView): StatusTone {
  if (engine.ready) return "ready";
  if (engine.state === "idle") return "idle";
  if (engine.state === "error") return "error";
  return "busy";
}

function modelTone(model: LocalModelView): StatusTone {
  if (model.status === "ready") return "ready";
  if (model.status === "loading" || model.status === "initializing") return "busy";
  return "error";
}

function Row({
  icon,
  title,
  detail,
  tone,
  state,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  tone: StatusTone;
  state: string;
}) {
  return (
    <div className="flex items-start gap-3 py-2.5">
      <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-surface-raised text-ink-muted">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-display text-body font-medium text-ink">{title}</span>
          <StatusDot tone={tone} pulse={tone === "busy"} label={state} />
        </div>
        <p className="mt-0.5 text-small text-ink-muted">{detail}</p>
      </div>
    </div>
  );
}

/**
 * The welcome surface has one job: get the person to speak. Identity, the
 * single voice control and a text alternative sit in one column; the local
 * runtime facts are collapsed into one quiet block below.
 */
export function WelcomeScreen({
  value,
  onChange,
  onSubmit,
  engine,
  network,
  model,
  offlineLabel,
  offlineDetail,
  workersReady,
  workerError,
  sttDownloadProgress,
  onDismissError,
  onRetryModel,
  onOpenSettings,
  isProcessing,
  isSpeaking,
  onVoiceTranscript,
  onVoiceError,
  processAudio,
  sttStatus,
  sttError,
}: WelcomeScreenProps) {
  const downloading =
    typeof sttDownloadProgress === "number" &&
    sttDownloadProgress > 0 &&
    sttDownloadProgress < 1;

  return (
    <section className="mx-auto flex w-full max-w-[52rem] flex-col px-4 pb-16 pt-8 sm:px-6 sm:pt-14">
      <div className="mx-auto flex w-full max-w-[34rem] flex-col items-center text-center">
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-small text-ink-muted">
          <StatusDot tone={engineTone(engine)} label={engine.engineLabel} />
          <span aria-hidden="true" className="text-line-strong">
            ·
          </span>
          <StatusDot
            tone={network.label.toLowerCase().includes("offline") ? "warning" : "idle"}
            label={network.label}
          />
        </div>

        <h1 className="mt-6 max-w-[20ch] font-display text-display font-semibold text-ink">
          Speak. It stays here.
        </h1>
        <p className="mt-4 max-w-[46ch] text-body-lg text-ink-muted">
          VoiceAI turns your voice into an answer using Whisper and a small
          language model running on this device. Nothing you say is uploaded.
        </p>

        <div className="mt-9">
          <ClientOnly fallback={<div className="h-28 w-28" aria-hidden="true" />}>
            <SmartVoiceInput
              onTranscription={onVoiceTranscript}
              onError={(error: Error) => onVoiceError(error.message)}
              isProcessing={isProcessing}
              disabled={isSpeaking}
              sttProcessAudio={processAudio}
              sttStatus={sttStatus}
              sttError={sttError ?? undefined}
            />
          </ClientOnly>
        </div>

        <form
          className="mt-8 w-full"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <label htmlFor="welcome-input" className="sr-only">
            Type a message instead
          </label>
          <div
            className={cn(
              "flex items-center gap-2 rounded-card border border-line bg-surface px-2 py-1.5",
              "transition-colors duration-fast ease-token-out focus-within:border-accent",
              "focus-within:ring-2 focus-within:ring-focus focus-within:ring-offset-2 focus-within:ring-offset-canvas",
            )}
          >
            <input
              id="welcome-input"
              type="text"
              value={value}
              onChange={(event) => onChange(event.target.value)}
              placeholder="Or type a message"
              disabled={isProcessing}
              className="min-h-[44px] flex-1 bg-transparent px-2 font-sans text-body text-ink placeholder:text-ink-subtle focus:outline-none disabled:opacity-60"
            />
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={isProcessing || !value.trim()}
              aria-label="Send message"
              className="h-9 w-9 px-0"
            >
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Button>
          </div>
          <p className="mt-2 text-small text-ink-subtle">
            Press Enter to send, or tap the microphone to start and stop
            recording.
          </p>
        </form>

        {(downloading || workerError) && (
          <div className="mt-5 w-full space-y-2 text-left">
            {downloading && (
              <div className="rounded-card border border-line bg-surface px-3 py-2.5">
                <div className="flex items-center justify-between text-small text-ink-muted">
                  <span>Preparing the speech model</span>
                  <span className="tabular-nums">
                    {Math.round((sttDownloadProgress ?? 0) * 100)}%
                  </span>
                </div>
                <div className="mt-2 h-1 overflow-hidden rounded-chip bg-surface-sunken">
                  <div
                    className="h-full rounded-chip bg-accent transition-[width] duration-slow ease-token-out motion-reduce:transition-none"
                    style={{ width: `${Math.min(100, Math.round((sttDownloadProgress ?? 0) * 100))}%` }}
                  />
                </div>
              </div>
            )}
            {workerError && (
              <ErrorBanner
                message={workerError}
                onDismiss={onDismissError}
                onRetry={onRetryModel}
              />
            )}
          </div>
        )}
      </div>

      <div className="mx-auto mt-12 w-full max-w-[34rem] rounded-card border border-line bg-surface px-4 py-1 sm:px-5">
        <p className="pt-3 text-micro uppercase tracking-[0.06em] text-ink-subtle">
          Running on this device
        </p>
        <div className="divide-y divide-line">
          <Row
            icon={<Mic aria-hidden="true" className="h-4 w-4" />}
            title="Speech to text"
            detail="Whisper tiny.en, 16 kHz capture"
            tone={engineTone(engine)}
            state={engine.ready ? "Ready" : engine.stateLabel}
          />
          <Row
            icon={<Cpu aria-hidden="true" className="h-4 w-4" />}
            title="Answer model"
            detail={model.model ?? "Flan-T5 small, loaded on demand"}
            tone={model.status === "idle" ? "idle" : modelTone(model)}
            state={
              model.status === "ready"
                ? "Loaded"
                : model.status === "loading" || model.status === "initializing"
                  ? `${Math.round(model.progress * 100)}%`
                  : model.status === "idle"
                    ? "Idle"
                    : "Unavailable"
            }
          />
          <Row
            icon={<Waves aria-hidden="true" className="h-4 w-4" />}
            title="Offline readiness"
            detail={offlineDetail ?? "Both models stay on disk once prepared"}
            tone={workersReady ? "ready" : "idle"}
            state={offlineLabel}
          />
        </div>
        <div className="flex flex-col gap-2 border-t border-line py-3 xs:flex-row xs:items-center xs:justify-between">
          <p className="text-small text-ink-subtle">
            {network.detail ?? "Connectivity is only used if you enable the browser fallback."}
          </p>
          <Button
            size="sm"
            variant="secondary"
            onClick={onOpenSettings}
            leadingIcon={<SettingsIcon className="h-4 w-4" />}
          >
            Settings
          </Button>
        </div>
      </div>
    </section>
  );
}
