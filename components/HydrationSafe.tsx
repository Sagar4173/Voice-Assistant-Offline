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
          <div className="min-h-screen bg-dark-950">
            <header className="bg-dark-800 border-b border-dark-600/50">
              <div className="max-w-7xl mx-auto px-4 py-4 sm:px-6 lg:px-8">
                <div className="flex items-center justify-center">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-neon-blue"></div>
                  <span className="ml-3 text-lg text-gray-300">
                    Loading Voice Assistant...
                  </span>
                </div>
              </div>
            </header>
            <main className="max-w-7xl mx-auto px-4 py-8 sm:px-6 lg:px-8">
              <div className="flex items-center justify-center h-96">
                <div className="text-center">
                  <div className="animate-pulse space-y-4">
                    <div className="h-4 bg-dark-700 rounded w-48 mx-auto"></div>
                    <div className="h-4 bg-dark-700 rounded w-36 mx-auto"></div>
                    <div className="h-4 bg-dark-700 rounded w-24 mx-auto"></div>
                  </div>
                </div>
              </div>
            </main>
          </div>
        )}
      </div>
    );
  }

  return <>{children}</>;
}
