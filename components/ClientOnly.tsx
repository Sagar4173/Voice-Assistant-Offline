import { useEffect, useState } from "react";

interface ClientOnlyProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  suppressHydrationWarning?: boolean;
}

export default function ClientOnly({
  children,
  fallback = null,
  suppressHydrationWarning = true,
}: ClientOnlyProps) {
  const [hasMounted, setHasMounted] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasMounted(true);
  }, []);

  if (!hasMounted) {
    return (
      <span suppressHydrationWarning={suppressHydrationWarning}>
        {fallback}
      </span>
    );
  }

  return <>{children}</>;
}
