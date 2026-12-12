import React from "react";
import { X } from "lucide-react";
import PerformanceMetricsComponent from "@/components/PerformanceMetrics";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { Composer, type ComposerProps } from "@/components/conversation/Composer";
import { MessageList, type MessageListProps } from "@/components/conversation/MessageList";
import { StatusRow, type StatusRowProps } from "@/components/conversation/StatusRow";
import type { PerformanceMetrics } from "@/types";

export interface ConversationViewProps {
  status: StatusRowProps;
  list: MessageListProps;
  composer: ComposerProps;
  error?: string | null;
  onDismissError: () => void;
  metricsOpen: boolean;
  metrics: PerformanceMetrics | null;
  averageMetrics: PerformanceMetrics | null;
  onCloseMetrics: () => void;
}

/**
 * Conversation layout: one flex column, the message list is the only scroller.
 * Height comes from the shell's 100dvh so mobile browser chrome and the soft
 * keyboard resize it instead of hiding the composer.
 */
export function ConversationView({
  status,
  list,
  composer,
  error,
  onDismissError,
  metricsOpen,
  metrics,
  averageMetrics,
  onCloseMetrics,
}: ConversationViewProps) {
  return (
    <div className="relative mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col px-3 sm:px-5">
      <div className="shrink-0 border-b border-line py-2.5">
        <StatusRow {...status} />
      </div>

      {error && (
        <ErrorBanner
          message={error}
          onDismiss={onDismissError}
          className="mt-2 shrink-0"
        />
      )}

      <MessageList {...list} />

      {metricsOpen && (
        <aside
          aria-label="Performance metrics"
          className="absolute right-3 top-14 z-20 w-[19rem] max-w-[calc(100%-1.5rem)] rounded-card border border-line bg-surface text-ink shadow-e2 sm:right-5"
        >
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <h2 className="font-display text-small font-medium text-ink">
              Performance
            </h2>
            <IconButton
              label="Close metrics"
              size="sm"
              icon={<X />}
              onClick={onCloseMetrics}
            />
          </div>
          <div className="max-h-[60vh] overflow-y-auto p-3">
            <PerformanceMetricsComponent
              metrics={metrics}
              averageMetrics={averageMetrics}
            />
          </div>
        </aside>
      )}

      <Composer {...composer} />
    </div>
  );
}
