// Enhanced Premium Header Component
import React, { useState, useEffect } from "react";
import { Mic, Zap, Wifi, WifiOff, Star, Sparkles } from "lucide-react";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import ClientOnly from "./ClientOnly";

interface EnhancedHeaderProps {
  className?: string;
}

export default function EnhancedHeader({
  className = "",
}: EnhancedHeaderProps) {
  const { isOnline } = useOfflineStatus();
  const { preferences, updatePreference } = useUserPreferences();
  const [currentTime, setCurrentTime] = useState<Date | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCurrentTime(new Date());
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <header className={`relative z-40 ${className}`}>
      {/* Premium Background with Animated Orbs */}
      <div className="absolute inset-0 overflow-hidden">
        <div className="absolute top-0 left-1/4 w-32 h-32 bg-gradient-to-r from-neon-blue/20 to-transparent rounded-full blur-3xl animate-pulse"></div>
        <div className="absolute top-0 right-1/4 w-24 h-24 bg-gradient-to-l from-neon-purple/20 to-transparent rounded-full blur-2xl animate-pulse delay-1000"></div>
      </div>

      <div className="relative glass-morphism border-0 border-b border-white/10 backdrop-blur-2xl">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 sm:h-20">
            {/* Logo and Brand */}
            <div className="flex items-center space-x-2 sm:space-x-4">
              <div className="relative">
                <div className="w-10 h-10 sm:w-12 sm:h-12 bg-gradient-to-r from-neon-blue via-neon-purple to-neon-green rounded-2xl flex items-center justify-center shadow-2xl">
                  <Mic className="w-4 h-4 sm:w-6 sm:h-6 text-white" />
                  <div className="absolute inset-0 bg-gradient-to-r from-neon-blue via-neon-purple to-neon-green rounded-2xl blur opacity-30 animate-pulse"></div>
                </div>
                <div className="absolute -top-1 -right-1">
                  <Star className="w-3 h-3 sm:w-4 sm:h-4 text-neon-yellow animate-pulse" />
                </div>
              </div>

              <div className="hidden sm:block">
                <h1 className="text-xl sm:text-2xl font-bold bg-gradient-to-r from-white via-neon-blue to-neon-purple bg-clip-text text-transparent">
                  VoiceAI
                </h1>
                <p className="text-xs text-gray-400 font-medium">
                  Premium Voice Assistant
                </p>
              </div>
            </div>

            {/* Status Indicators */}
            <div className="flex items-center space-x-2 sm:space-x-4 lg:space-x-6">
              {/* Connection Status */}
              <ClientOnly fallback={null}>
                <div className="flex items-center space-x-2">
                  <div
                    className={`w-3 h-3 rounded-full animate-pulse ${
                      isOnline
                        ? "bg-neon-green shadow-neon-green"
                        : "bg-red-500 shadow-red-500"
                    }`}
                  ></div>
                  <div className="hidden md:flex items-center space-x-2">
                    {isOnline ? (
                      <Wifi className="w-4 h-4 text-neon-green" />
                    ) : (
                      <WifiOff className="w-4 h-4 text-red-400" />
                    )}
                    <span
                      className={`text-sm font-medium ${
                        isOnline ? "text-neon-green" : "text-red-400"
                      }`}
                    >
                      {isOnline ? "Network online" : "Network offline"}
                    </span>
                  </div>
                </div>
              </ClientOnly>

              {/* Current Time */}
              <div className="hidden lg:flex items-center space-x-2 px-3 py-1 bg-dark-800/40 rounded-lg backdrop-blur-sm border border-dark-600/30">
                <div className="w-2 h-2 bg-neon-blue rounded-full animate-pulse"></div>
                <span className="text-sm font-mono text-gray-300">
                  {currentTime ? currentTime.toLocaleTimeString("en-US", {
                    hour12: false,
                    hour: "2-digit",
                    minute: "2-digit",
                  }) : "--:--"}
                </span>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center space-x-2">
                {/* Premium Badge */}
                <div className="hidden xl:flex items-center space-x-2 px-3 py-1 bg-gradient-to-r from-neon-yellow/20 to-neon-orange/20 rounded-lg border border-neon-yellow/30 backdrop-blur-sm">
                  <Sparkles className="w-4 h-4 text-neon-yellow" />
                  <span className="text-xs font-semibold text-neon-yellow">
                    PRO
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
