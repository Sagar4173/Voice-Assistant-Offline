// Enhanced Loading Component with Premium Animations
import React, { useState, useEffect } from "react";
import {
  Mic,
  MessageSquare,
  Volume2,
  Zap,
  Brain,
  Sparkles,
} from "lucide-react";

interface EnhancedLoadingProps {
  message?: string;
  type?: "processing" | "thinking" | "speaking" | "listening" | "loading";
  progress?: number;
  className?: string;
}

export default function EnhancedLoading({
  message = "Processing...",
  type = "loading",
  progress,
  className = "",
}: EnhancedLoadingProps) {
  const [dots, setDots] = useState("");
  const [currentPhase, setCurrentPhase] = useState(0);

  // Animated dots effect
  useEffect(() => {
    const interval = setInterval(() => {
      setDots((prev) => (prev.length >= 3 ? "" : prev + "."));
    }, 500);
    return () => clearInterval(interval);
  }, []);

  // Phase animation for processing
  useEffect(() => {
    if (type === "processing" || type === "thinking") {
      const interval = setInterval(() => {
        setCurrentPhase((prev) => (prev + 1) % 4);
      }, 800);
      return () => clearInterval(interval);
    }
  }, [type]);

  const getIcon = () => {
    switch (type) {
      case "listening":
        return <Mic className="w-6 h-6" />;
      case "thinking":
        return <Brain className="w-6 h-6" />;
      case "speaking":
        return <Volume2 className="w-6 h-6" />;
      case "processing":
        return <Zap className="w-6 h-6" />;
      default:
        return <MessageSquare className="w-6 h-6" />;
    }
  };

  const getGradient = () => {
    switch (type) {
      case "listening":
        return "from-neon-green to-neon-blue";
      case "thinking":
        return "from-neon-purple to-neon-pink";
      case "speaking":
        return "from-neon-blue to-neon-purple";
      case "processing":
        return "from-neon-yellow to-neon-orange";
      default:
        return "from-neon-blue to-neon-purple";
    }
  };

  const phases = [
    "Initializing",
    "Processing audio",
    "Analyzing content",
    "Generating response",
  ];

  return (
    <div
      className={`flex flex-col items-center justify-center space-y-6 ${className}`}
    >
      {/* Main Loading Animation */}
      <div className="relative">
        {/* Outer Spinning Ring */}
        <div
          className={`w-20 h-20 rounded-full border-4 border-transparent bg-gradient-to-r ${getGradient()} p-1 animate-spin`}
        >
          <div className="w-full h-full rounded-full bg-dark-900"></div>
        </div>

        {/* Inner Icon Container */}
        <div className={`absolute inset-0 flex items-center justify-center`}>
          <div
            className={`w-12 h-12 rounded-full bg-gradient-to-r ${getGradient()} flex items-center justify-center text-white shadow-2xl animate-pulse`}
          >
            {getIcon()}
          </div>
        </div>

        {/* Floating Particles */}
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-2 left-4 w-1 h-1 bg-neon-blue rounded-full animate-ping delay-0"></div>
          <div className="absolute top-6 right-2 w-1 h-1 bg-neon-purple rounded-full animate-ping delay-300"></div>
          <div className="absolute bottom-4 left-2 w-1 h-1 bg-neon-green rounded-full animate-ping delay-600"></div>
          <div className="absolute bottom-2 right-6 w-1 h-1 bg-neon-yellow rounded-full animate-ping delay-900"></div>
        </div>

        {/* Pulsing Outer Glow */}
        <div
          className={`absolute inset-0 rounded-full bg-gradient-to-r ${getGradient()} opacity-20 blur-xl animate-pulse scale-150`}
        ></div>
      </div>

      {/* Progress Bar (if provided) */}
      {progress !== undefined && (
        <div className="w-64 bg-dark-800/60 rounded-full h-2 backdrop-blur-sm border border-dark-600/50 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-neon-blue to-neon-purple rounded-full transition-all duration-300 relative overflow-hidden"
            style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
          >
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/30 to-transparent animate-pulse"></div>
          </div>
        </div>
      )}

      {/* Status Text */}
      <div className="text-center space-y-2">
        <h3
          className={`text-lg font-semibold bg-gradient-to-r ${getGradient()} bg-clip-text text-transparent`}
        >
          {message}
          {dots}
        </h3>

        {/* Phase Indicator for Processing */}
        {(type === "processing" || type === "thinking") && (
          <div className="flex items-center justify-center space-x-2">
            {phases.map((phase, index) => (
              <div key={index} className="flex items-center space-x-1">
                <div
                  className={`w-2 h-2 rounded-full transition-all duration-300 ${
                    index === currentPhase
                      ? `bg-gradient-to-r ${getGradient()} animate-pulse`
                      : index < currentPhase
                      ? "bg-neon-green"
                      : "bg-dark-600"
                  }`}
                ></div>
                {index < phases.length - 1 && (
                  <div
                    className={`w-8 h-0.5 transition-all duration-300 ${
                      index < currentPhase ? "bg-neon-green" : "bg-dark-600"
                    }`}
                  ></div>
                )}
              </div>
            ))}
          </div>
        )}

        <p className="text-sm text-gray-400 max-w-xs">
          {type === "listening" && "Listening to your voice input..."}
          {type === "thinking" && "AI is analyzing your request..."}
          {type === "speaking" && "Converting text to speech..."}
          {type === "processing" && "Processing through AI pipeline..."}
          {type === "loading" && "Initializing voice assistant..."}
        </p>
      </div>

      {/* Floating Action Indicators */}
      <div className="flex items-center space-x-4 opacity-60">
        <div className="flex items-center space-x-2">
          <div className="w-3 h-3 bg-neon-green rounded-full animate-pulse"></div>
          <span className="text-xs text-gray-400">STT Ready</span>
        </div>
        <div className="flex items-center space-x-2">
          <div className="w-3 h-3 bg-neon-blue rounded-full animate-pulse delay-300"></div>
          <span className="text-xs text-gray-400">AI Online</span>
        </div>
        <div className="flex items-center space-x-2">
          <div className="w-3 h-3 bg-neon-purple rounded-full animate-pulse delay-600"></div>
          <span className="text-xs text-gray-400">TTS Ready</span>
        </div>
      </div>

      {/* Premium Sparkle Effect */}
      <div className="absolute top-0 left-1/2 transform -translate-x-1/2 -translate-y-4">
        <Sparkles className="w-4 h-4 text-neon-yellow animate-pulse opacity-60" />
      </div>
    </div>
  );
}
