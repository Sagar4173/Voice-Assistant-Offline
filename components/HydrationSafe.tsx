import { useEffect, useState } from "react";

interface HydrationSafeProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  suppressHydrationWarning?: boolean;
}

export default function HydrationSafe({
  children,
  fallback,
  suppressHydrationWarning = true,
}: HydrationSafeProps) {
  const [hasMounted, setHasMounted] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasMounted(true);
  }, []);

  if (!hasMounted) {
    return (
      <div suppressHydrationWarning={suppressHydrationWarning}>
        {fallback || (
          <div className="min-h-dvh bg-canvas">
            <header className="border-b border-line bg-canvas">
              <div className="mx-auto flex h-14 max-w-6xl items-center justify-center px-4 sm:h-16 sm:px-6">
                <div
                  aria-hidden="true"
                  className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-accent motion-reduce:animate-none"
                />
                <span className="ml-3 text-small text-ink-muted">
                  Loading VoiceAI…
                </span>
              </div>
            </header>
            <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
              <div className="mx-auto max-w-xl animate-pulse space-y-4 motion-reduce:animate-none">
                <div className="h-4 w-48 rounded-xs bg-surface-sunken" />
                <div className="h-4 w-36 rounded-xs bg-surface-sunken" />
                <div className="h-4 w-24 rounded-xs bg-surface-sunken" />
              </div>
            </main>
          </div>
        )}
      </div>
    );
  }

  return <>{children}</>;
}
