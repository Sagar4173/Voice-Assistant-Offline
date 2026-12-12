import React from "react";
import {
  Activity,
  Settings as SettingsIcon,
  Trash2,
} from "lucide-react";
import { cn } from "@/components/ui/cn";
import { IconButton } from "@/components/ui/IconButton";
import { StatusDot } from "@/components/ui/StatusDot";
import { Tooltip } from "@/components/ui/Tooltip";
import type { StatusTone } from "@/components/ui/StatusDot";

export interface SpeechEngineView {
  ready: boolean;
  state:
    | "idle"
    | "loading"
    | "downloading"
    | "ready"
    | "error"
    | "fallback";
  engineLabel: string;
  stateLabel: string;
  detail?: string;
}

export interface NetworkView {
  label: string;
  detail?: string;
}

export interface LocalModelView {
  status:
    | "idle"
    | "initializing"
    | "loading"
    | "ready"
    | "error"
    | "not-installed"
    | "corrupt";
  progress: number;
  model?: string | null;
  error?: string | null;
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

function modelLabel(model: LocalModelView): string {
  switch (model.status) {
    case "ready":
      return "Local AI ready";
    case "loading":
    case "initializing":
      return `Loading AI ${Math.round(model.progress * 100)}%`;
    case "not-installed":
      return "AI not installed";
    case "corrupt":
      return "AI model corrupt";
    default:
      return "Local AI error";
  }
}

interface ChipProps {
  tone: StatusTone;
  label: string;
  detail?: string;
  className?: string;
  compactLabel?: string;
}

function Chip({ tone, label, detail, className, compactLabel }: ChipProps) {
  return (
    <span
      title={detail}
      className={cn(
        "inline-flex h-8 items-center gap-2 rounded-chip border border-line bg-surface px-2.5",
        "text-small text-ink-muted",
        className,
      )}
    >
      <StatusDot tone={tone} pulse={tone === "busy"} />
      {compactLabel ? (
        <>
          <span className="hidden sm:inline">{label}</span>
          <span className="sm:hidden">{compactLabel}</span>
        </>
      ) : (
        <span className="whitespace-nowrap">{label}</span>
      )}
    </span>
  );
}

export interface StatusRowProps {
  messageCount: number;
  engine: SpeechEngineView;
  network: NetworkView;
  model: LocalModelView;
  latencyMs?: number | null;
  metricsOpen: boolean;
  onToggleMetrics: () => void;
  onClear: () => void;
  onOpenSettings: () => void;
}

/**
 * The single place conversation status lives: engine, network and local model.
 * Nothing here duplicates the header, which carries identity and actions only.
 */
export function StatusRow({
  messageCount,
  engine,
  network,
  model,
  latencyMs,
  metricsOpen,
  onToggleMetrics,
  onClear,
  onOpenSettings,
}: StatusRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="mr-auto flex items-baseline gap-2">
        <h1 className="font-display text-h3 text-ink">Conversation</h1>
        <span className="text-small tabular-nums text-ink-subtle">
          {messageCount} {messageCount === 1 ? "message" : "messages"}
        </span>
      </div>

      <Chip
        tone={engineTone(engine)}
        label={`${engine.engineLabel}${engine.ready ? "" : ` · ${engine.stateLabel}`}`}
        compactLabel={engine.ready ? engine.engineLabel : engine.stateLabel}
        detail={engine.detail}
      />
      <Chip
        tone={network.label.toLowerCase().includes("offline") ? "warning" : "idle"}
        label={network.label}
        compactLabel={network.label.toLowerCase().includes("offline") ? "Offline" : "Online"}
        detail={network.detail}
      />
      {model.status !== "idle" && (
        <Chip
          tone={modelTone(model)}
          label={modelLabel(model)}
          compactLabel="AI"
          detail={model.error ?? `Local model: ${model.model ?? "flan-t5-small"}`}
          className="hidden xs:inline-flex"
        />
      )}

      {typeof latencyMs === "number" && (
        <button
          type="button"
          onClick={onToggleMetrics}
          aria-pressed={metricsOpen}
          aria-label={`Performance metrics, ${Math.round(latencyMs)} milliseconds`}
          className={cn(
            "inline-flex h-11 items-center gap-1.5 rounded-chip border px-2.5 text-small tabular-nums transition-colors duration-fast ease-token-out sm:h-8",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
            metricsOpen
              ? "border-accent bg-accent-soft text-accent-strong"
              : "border-line bg-surface text-ink-muted hover:border-line-strong hover:text-ink",
          )}
          title={metricsOpen ? "Hide metrics" : "Show performance metrics"}
        >
          <Activity aria-hidden="true" className="h-3.5 w-3.5" />
          {Math.round(latencyMs)}ms
        </button>
      )}

      <div className="flex items-center gap-1">
        <Tooltip label="Clear conversation" side="bottom">
          <IconButton
            label="Clear conversation"
            size="md"
            variant="ghost"
            onClick={onClear}
            icon={<Trash2 />}
            disabled={messageCount === 0}
          />
        </Tooltip>
        <Tooltip label="Settings" side="bottom">
          <IconButton
            label="Settings"
            size="sm"
            variant="ghost"
            onClick={onOpenSettings}
            icon={<SettingsIcon />}
          />
        </Tooltip>
      </div>
    </div>
  );
}
