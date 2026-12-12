// Enhanced Premium Header Component
import React from "react";
import { Mic, Settings as SettingsIcon } from "lucide-react";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { IconButton } from "@/components/ui/IconButton";
import ClientOnly from "./ClientOnly";

interface EnhancedHeaderProps {
  className?: string;
  onOpenSettings?: () => void;
}

/**
 * Identity and global actions only. Engine, network and model status belong to
 * the screen below, so nothing here duplicates them.
 */
export default function EnhancedHeader({
  className = "",
  onOpenSettings,
}: EnhancedHeaderProps) {
  return (
    <header
      className={`relative z-40 border-b border-line bg-canvas ${className}`}
    >
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <div className="flex h-14 items-center justify-between sm:h-16">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent-strong">
              <Mic aria-hidden="true" className="h-4 w-4" />
            </span>

            <div className="min-w-0">
              <span className="block truncate font-display text-body-lg font-semibold tracking-tight text-ink">
                VoiceAI
              </span>
              <p className="hidden truncate text-micro text-ink-subtle sm:block">
                Private voice, on this device
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <ClientOnly fallback={null}>
              <ThemeToggle />
            </ClientOnly>
            {onOpenSettings && (
              <IconButton
                label="Open settings"
                variant="ghost"
                onClick={onOpenSettings}
                icon={<SettingsIcon aria-hidden="true" className="h-4 w-4" />}
              />
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
