import { useEffect, useState } from "react";

interface SafeTimeProps {
  timestamp: number;
  format?: "time" | "relative" | "full";
  className?: string;
}

export default function SafeTime({
  timestamp,
  format = "time",
  className = "",
}: SafeTimeProps) {
  const [mounted, setMounted] = useState(false);
  const [formattedTime, setFormattedTime] = useState("--:--");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);

    // Calculate time format based on the format prop
    const calculateTime = () => {
      const date = new Date(timestamp);
      let calculatedTime;

      switch (format) {
        case "relative":
          const now = Date.now();
          const diff = now - timestamp;
          const seconds = Math.floor(diff / 1000);
          const minutes = Math.floor(seconds / 60);
          const hours = Math.floor(minutes / 60);

          if (hours > 0) {
            calculatedTime = `${hours}h ${minutes % 60}m ago`;
          } else if (minutes > 0) {
            calculatedTime = `${minutes}m ${seconds % 60}s ago`;
          } else {
            calculatedTime = `${seconds}s ago`;
          }
          break;
        case "full":
          const year = date.getFullYear();
          const month = String(date.getMonth() + 1).padStart(2, "0");
          const day = String(date.getDate()).padStart(2, "0");
          const hours24 = String(date.getHours()).padStart(2, "0");
          const mins = String(date.getMinutes()).padStart(2, "0");
          const secs = String(date.getSeconds()).padStart(2, "0");
          calculatedTime = `${year}-${month}-${day} ${hours24}:${mins}:${secs}`;
          break;
        case "time":
        default:
          const h = String(date.getHours()).padStart(2, "0");
          const m = String(date.getMinutes()).padStart(2, "0");
          const s = String(date.getSeconds()).padStart(2, "0");
          calculatedTime = `${h}:${m}:${s}`;
          break;
      }

      return calculatedTime;
    };

    // Set initial time
    setFormattedTime(calculateTime());

    // For relative time, update every second
    if (format === "relative") {
      const interval = setInterval(() => {
        setFormattedTime(calculateTime());
      }, 1000);

      return () => clearInterval(interval);
    }
  }, [timestamp, format]);

  // Always show the fallback until mounted to prevent hydration mismatch
  if (!mounted) {
    return (
      <span className={className} suppressHydrationWarning>
        --:--
      </span>
    );
  }

  return (
    <span className={className} suppressHydrationWarning>
      {formattedTime}
    </span>
  );
}
