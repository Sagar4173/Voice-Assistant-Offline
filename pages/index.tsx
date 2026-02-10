import React, { useState, useCallback, useEffect, useRef } from "react";
import Head from "next/head";
import {
  MessageSquare,
  Volume2,
  VolumeX,
  Settings,
  Trash2,
  Mic,
  Zap,
  Shield,
  Cpu,
  Headphones,
  Activity,
  Star,
  CheckCircle,
  PlayCircle,
  WifiOff,
  Wifi,
  Brain,
  Sparkles,
  ArrowRight,
} from "lucide-react";
import SmartVoiceInput from "@/components/SmartVoiceInput";
import PerformanceMetrics from "@/components/PerformanceMetrics";
import ClientOnly from "@/components/ClientOnly";
import HydrationSafe from "@/components/HydrationSafe";
import EnhancedHeader from "@/components/EnhancedHeader";
import EnhancedMessage from "@/components/EnhancedMessage";
import EnhancedLoading from "@/components/EnhancedLoading";
import { useWebWorkers } from "@/hooks/useWebWorkers";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import {
  ConversationMessage,
  PerformanceMetrics as IPerformanceMetrics,
} from "@/types";
import { performanceTracker } from "@/utils/performanceTracker";
import { queueChatRequest, processOfflineQueue } from "@/utils/offlineQueue";
import AccessibilityEnhancement from "@/components/AccessibilityEnhancement";
import SettingsPanel from "@/components/SettingsPanel";
import OnboardingExperience from "@/components/OnboardingExperience";
import OfflineIndicator from "@/components/OfflineIndicator";

export default function Home() {
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [currentTranscript, setCurrentTranscript] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [metrics, setMetrics] = useState<IPerformanceMetrics | null>(null);
  const [averageMetrics, setAverageMetrics] =
    useState<IPerformanceMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);

  // Use a ref for message ID counter to avoid hydration issues
  const messageIdCounter = useRef(0);

  const {
    status: workerStatus,
    processAudio,
    synthesizeSpeech,
    areWorkersReady,
    error: workerError,
  } = useWebWorkers({
    onError: (err) => setError(err.message),
  });

  const { isOnline, processQueue } = useOfflineStatus();

  // Add a message to the conversation
  const addMessage = useCallback(
    (type: "user" | "assistant", content: string, audioUrl?: string) => {
      const message: ConversationMessage = {
        id: `msg-${++messageIdCounter.current}`,
        type,
        content,
        timestamp: Date.now(),
        audioUrl,
      };
      setMessages((prev) => [...prev, message]);
      return message;
    },
    [],
  );

  // Handle speech transcript processing
  const handleTranscript = useCallback(
    async (transcript: string) => {
      // Filter Whisper noise artifacts before processing
      // Match any [UPPERCASE_TAG] pattern Whisper uses for non-speech events
      const cleaned = (transcript || "")
        .replace(/\[[A-Z_]+\]/g, "")
        .replace(/^[\s.,!?;:]+$/, "")
        .trim();

      if (!cleaned) {
        console.warn("handleTranscript: Empty transcript received");
        return;
      }
      transcript = cleaned;

      setIsProcessing(true);
      setError(null);
      setCurrentTranscript(transcript);

      try {
        performanceTracker.startTimer("total-pipeline");
        addMessage("user", transcript);

        // Step 1: API Call to Gemini (skip STT since we already have transcript)
        performanceTracker.startTimer("api-call");
        let apiResponse: any;
        let apiCallLatency: number;

        if (isOnline) {
          try {
            const response = await fetch("/api/chat", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                message: transcript,
                conversationHistory: messages.slice(-10).map((msg) => ({
                  role: msg.type === "user" ? "user" : "assistant",
                  content: msg.content,
                })),
              }),
            });

            if (!response.ok) {
              // Parse the error response for a user-friendly message
              const errBody = await response.json().catch(() => ({}));
              const errMsg =
                errBody.message || `API request failed: ${response.statusText}`;

              // Only queue for network/server errors — NOT for rate limits or
              // client errors, which would just fail again immediately.
              if (response.status >= 500) {
                queueChatRequest(
                  transcript,
                  messages.slice(-10).map((msg) => ({
                    role: msg.type === "user" ? "user" : "assistant",
                    content: msg.content,
                  })),
                );
                apiCallLatency = performanceTracker.endTimer("api-call");
                throw new Error(
                  "AI service temporarily unavailable. Request queued for retry.",
                );
              }

              apiCallLatency = performanceTracker.endTimer("api-call");
              throw new Error(errMsg);
            }

            apiResponse = await response.json();
            apiCallLatency = performanceTracker.endTimer("api-call");
          } catch (error) {
            // Re-throw errors we already handled above
            if (error instanceof Error && error.message) {
              // If it's a fetch() network failure (not an HTTP error we already
              // handled), queue for offline replay.
              if (
                !apiCallLatency! &&
                (error.message.includes("fetch") ||
                  error.message.includes("network") ||
                  error.message.includes("Failed to fetch"))
              ) {
                queueChatRequest(
                  transcript,
                  messages.slice(-10).map((msg) => ({
                    role: msg.type === "user" ? "user" : "assistant",
                    content: msg.content,
                  })),
                );
                apiCallLatency = performanceTracker.endTimer("api-call");
                throw new Error(
                  "Unable to reach AI service. Request queued for when connection is restored.",
                );
              }
              throw error;
            }
            apiCallLatency = performanceTracker.endTimer("api-call");
            throw error;
          }
        } else {
          // Offline mode - queue the request using the new offline queue
          queueChatRequest(
            transcript,
            messages.slice(-10).map((msg) => ({
              role: msg.type === "user" ? "user" : "assistant",
              content: msg.content,
            })),
          );

          apiCallLatency = performanceTracker.endTimer("api-call");
          throw new Error(
            "Currently offline. Request queued for when connection is restored.",
          );
        }

        const responseText = apiResponse.message;
        addMessage("assistant", responseText);

        // Step 2: Text-to-Speech
        setIsSpeaking(true);
        performanceTracker.startTimer("tts-processing");

        try {
          await synthesizeSpeech(responseText);
          const ttsLatency = performanceTracker.endTimer("tts-processing");

          // Audio is played directly by the TTS engine (Web Speech API)
          // No need to call playAudio() separately

          // Calculate and store metrics
          const totalLatency = performanceTracker.endTimer("total-pipeline");
          const newMetrics: IPerformanceMetrics = {
            sttLatency: 0, // STT not used in real-time recognition
            apiCallLatency: apiCallLatency,
            ttsLatency,
            totalLatency,
            timestamp: Date.now(),
          };

          setMetrics(newMetrics);

          // Update running average
          setAverageMetrics((prev) => {
            if (!prev) return newMetrics;
            const alpha = 0.3; // Smoothing factor
            return {
              sttLatency: 0,
              apiCallLatency:
                prev.apiCallLatency * (1 - alpha) +
                newMetrics.apiCallLatency * alpha,
              ttsLatency:
                prev.ttsLatency * (1 - alpha) + newMetrics.ttsLatency * alpha,
              totalLatency:
                prev.totalLatency * (1 - alpha) +
                newMetrics.totalLatency * alpha,
              timestamp: newMetrics.timestamp,
            };
          });
        } catch (ttsError) {
          console.error("TTS Error:", ttsError);
          setError(`Speech synthesis failed: ${ttsError}`);
        }
      } catch (error) {
        console.error("handleTranscript Error:", error);
        setError(error instanceof Error ? error.message : String(error));

        // Add error message to conversation
        addMessage(
          "assistant",
          "I'm sorry, I encountered an error processing your request. Please try again.",
        );
      } finally {
        setIsProcessing(false);
        setIsSpeaking(false);
        setCurrentTranscript("");
      }
    },
    [addMessage, messages, isOnline, synthesizeSpeech],
  );

  // Process offline queue when coming back online
  useEffect(() => {
    const handleProcessQueue = async () => {
      if (isOnline) {
        await processQueue(async (operation) => {
          if (operation.type === "chat") {
            try {
              const response = await fetch("/api/chat", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                },
                body: JSON.stringify(operation.data),
              });

              if (response.ok) {
                const result = await response.json();
                addMessage("assistant", `[Delayed Response] ${result.message}`);
                return true;
              }
            } catch (error) {
              console.error("Failed to process queued operation:", error);
            }
          }
          return false;
        });
      }
    };

    window.addEventListener("processOfflineQueue", handleProcessQueue);
    return () =>
      window.removeEventListener("processOfflineQueue", handleProcessQueue);
  }, [isOnline, processQueue, addMessage]);

  // Handle offline queue events from the new queue system
  useEffect(() => {
    const handleQueuedResponse = (event: CustomEvent) => {
      const { response, originalData } = event.detail;
      addMessage("assistant", `[Queued Response] ${response.message}`);
    };

    const handleQueueProcessed = (event: CustomEvent) => {
      const { processedCount } = event.detail;
      if (processedCount > 0) {
        console.log(`Processed ${processedCount} queued requests`);
        // You could show a toast notification here
      }
    };

    // Process offline queue when coming back online
    const handleOnline = () => {
      processOfflineQueue().catch(console.error);
    };

    window.addEventListener(
      "queued-chat-response",
      handleQueuedResponse as EventListener,
    );
    window.addEventListener(
      "offline-queue-processed",
      handleQueueProcessed as EventListener,
    );
    window.addEventListener("online", handleOnline);

    return () => {
      window.removeEventListener(
        "queued-chat-response",
        handleQueuedResponse as EventListener,
      );
      window.removeEventListener(
        "offline-queue-processed",
        handleQueueProcessed as EventListener,
      );
      window.removeEventListener("online", handleOnline);
    };
  }, [addMessage]);

  // Clear conversation
  const clearConversation = useCallback(() => {
    setMessages([]);
    setCurrentTranscript("");
    setError(null);
    performanceTracker.clearMetrics();
    setMetrics(null);
    setAverageMetrics(null);
  }, []);

  // Check if user has completed onboarding
  useEffect(() => {
    const hasOnboarded = localStorage.getItem("voice-assistant-onboarded");
    if (!hasOnboarded) {
      setShowOnboarding(true);
    }
  }, []);

  const handleOnboardingComplete = useCallback(() => {
    localStorage.setItem("voice-assistant-onboarded", "true");
    setShowOnboarding(false);
  }, []);

  return (
    <>
      <Head>
        <title>Voice Assistant - AI Powered Dark</title>
        <meta
          name="description"
          content="Next-generation voice assistant with offline capabilities and real-time AI conversation - Enhanced Dark Theme"
        />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>

      <HydrationSafe>
        <AccessibilityEnhancement>
          <div className="min-h-screen relative overflow-x-hidden">
            {/* Ultra Cyberpunk Floating Particles Background */}
            <div className="fixed inset-0 pointer-events-none z-0">
              {/* Primary Neon Blue Particles */}
              <div className="particle-blue particle-size-lg particle-pos-1 particle-delay-1 particle-duration-normal" />
              <div className="particle-blue particle-size-md particle-pos-5 particle-delay-3 particle-duration-slow" />
              <div className="particle-blue particle-size-sm particle-pos-9 particle-delay-5 particle-duration-fast" />
              <div className="particle-blue particle-size-xl particle-pos-13 particle-delay-2 particle-duration-slower" />
              <div className="particle-blue particle-size-md particle-pos-17 particle-delay-4 particle-duration-normal" />
              <div className="particle-blue particle-size-sm particle-pos-21 particle-delay-6 particle-duration-slow" />
              <div className="particle-blue particle-size-lg particle-pos-3 particle-delay-7 particle-duration-fast" />
              <div className="particle-blue particle-size-md particle-pos-7 particle-delay-1 particle-duration-slower" />
              <div className="particle-blue particle-size-xl particle-pos-11 particle-delay-8 particle-duration-normal" />
              <div className="particle-blue particle-size-sm particle-pos-15 particle-delay-3 particle-duration-slow" />
              <div className="particle-blue particle-size-lg particle-pos-19 particle-delay-5 particle-duration-fast" />
              <div className="particle-blue particle-size-md particle-pos-23 particle-delay-2 particle-duration-slower" />
              <div className="particle-blue particle-size-sm particle-pos-2 particle-delay-7 particle-duration-normal" />
              <div className="particle-blue particle-size-xl particle-pos-6 particle-delay-4 particle-duration-slow" />
              <div className="particle-blue particle-size-md particle-pos-10 particle-delay-6 particle-duration-fast" />

              {/* Purple Floating Orbs */}
              <div className="particle-purple particle-size-sm particle-pos-4 particle-delay-2 particle-duration-normal" />
              <div className="particle-purple particle-size-xs particle-pos-8 particle-delay-4 particle-duration-slow" />
              <div className="particle-purple particle-size-md particle-pos-12 particle-delay-6 particle-duration-fast" />
              <div className="particle-purple particle-size-sm particle-pos-16 particle-delay-1 particle-duration-slower" />
              <div className="particle-purple particle-size-xs particle-pos-20 particle-delay-8 particle-duration-normal" />
              <div className="particle-purple particle-size-md particle-pos-1 particle-delay-3 particle-duration-slow" />
              <div className="particle-purple particle-size-sm particle-pos-5 particle-delay-5 particle-duration-fast" />
              <div className="particle-purple particle-size-xs particle-pos-9 particle-delay-7 particle-duration-slower" />
              <div className="particle-purple particle-size-md particle-pos-13 particle-delay-2 particle-duration-normal" />
              <div className="particle-purple particle-size-sm particle-pos-17 particle-delay-4 particle-duration-slow" />

              {/* Green Energy Particles */}
              <div className="particle-green particle-size-md particle-pos-14 particle-delay-3 particle-duration-normal" />
              <div className="particle-green particle-size-sm particle-pos-18 particle-delay-5 particle-duration-slow" />
              <div className="particle-green particle-size-lg particle-pos-22 particle-delay-7 particle-duration-fast" />
              <div className="particle-green particle-size-md particle-pos-2 particle-delay-1 particle-duration-slower" />
              <div className="particle-green particle-size-sm particle-pos-6 particle-delay-8 particle-duration-normal" />
              <div className="particle-green particle-size-lg particle-pos-10 particle-delay-4 particle-duration-slow" />
              <div className="particle-green particle-size-md particle-pos-3 particle-delay-6 particle-duration-fast" />
              <div className="particle-green particle-size-sm particle-pos-7 particle-delay-2 particle-duration-slower" />

              {/* Holographic Grid Overlay */}
              <div className="holographic-grid" />

              {/* Ambient Light Rays */}
              <div className="absolute top-0 left-1/4 w-1 h-full bg-gradient-to-b from-neon-blue/10 via-transparent to-transparent transform rotate-12" />
              <div className="absolute top-0 right-1/3 w-1 h-full bg-gradient-to-b from-neon-purple/8 via-transparent to-transparent transform -rotate-12" />
            </div>
            {/* Animated Background */}
            <div className="fixed inset-0 pointer-events-none">
              <div className="absolute inset-0 bg-gradient-to-br from-cyber-background via-dark-900 to-cyber-surface"></div>
              <div className="absolute inset-0 bg-cyber-grid opacity-10"></div>

              {/* Floating Orbs */}
              <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-gradient-to-r from-neon-blue/10 to-neon-purple/10 rounded-full blur-3xl animate-float"></div>
              <div className="absolute bottom-1/4 right-1/4 w-80 h-80 bg-gradient-to-r from-neon-purple/10 to-neon-green/10 rounded-full blur-3xl animate-float-delayed"></div>
              <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 w-64 h-64 bg-gradient-to-r from-neon-green/10 to-neon-blue/10 rounded-full blur-3xl animate-float-delayed-2"></div>

              {/* Particles */}
              <div className="absolute top-10 left-10 w-2 h-2 bg-neon-blue rounded-full animate-pulse opacity-60"></div>
              <div className="absolute top-1/3 right-20 w-1 h-1 bg-neon-green rounded-full animate-ping opacity-40"></div>
              <div className="absolute bottom-20 left-1/3 w-1.5 h-1.5 bg-neon-purple rounded-full animate-bounce opacity-50"></div>
              <div className="absolute top-2/3 right-1/3 w-1 h-1 bg-neon-pink rounded-full animate-pulse opacity-30"></div>
            </div>

            {/* Enhanced Header */}
            <EnhancedHeader className="sticky top-0 z-40" />

            <main className="container-responsive py-4 sm:py-6 lg:py-8 relative z-10">
              {/* Hero Section */}
              <div className="text-center mb-8 sm:mb-12 relative">
                <div className="relative inline-block">
                  <h1 className="text-responsive-4xl font-bold text-gradient mb-3 sm:mb-4 animate-float font-cyber px-2">
                    AI Voice Assistant
                  </h1>
                  <div className="absolute -inset-1 bg-gradient-to-r from-neon-blue via-neon-purple to-neon-green rounded-lg blur opacity-25 animate-pulse"></div>
                </div>
                <p className="text-responsive-lg text-gray-300 max-w-3xl mx-auto leading-relaxed px-4">
                  Experience the future of human-AI interaction with our
                  advanced voice assistant.
                  <br className="hidden sm:block" />
                  <span className="text-neon-blue font-semibold">
                    Privacy-focused, lightning-fast, and completely
                    offline-capable.
                  </span>
                </p>

                {/* Enhanced Status badges */}
                <div className="flex flex-wrap justify-center items-center gap-3 sm:gap-4 mt-6 sm:mt-8 px-4">
                  <div className="flex items-center space-x-2 px-3 py-2 sm:px-4 sm:py-2 bg-neon-green/10 rounded-full border border-neon-green/30 backdrop-blur-sm hover:bg-neon-green/20 transition-all duration-300">
                    <div className="w-2 h-2 bg-neon-green rounded-full animate-pulse shadow-neon-green"></div>
                    <span className="text-xs sm:text-sm font-medium text-neon-green whitespace-nowrap">
                      Privacy Protected
                    </span>
                  </div>
                  <div className="flex items-center space-x-2 px-3 py-2 sm:px-4 sm:py-2 bg-neon-blue/10 rounded-full border border-neon-blue/30 backdrop-blur-sm hover:bg-neon-blue/20 transition-all duration-300">
                    <Zap className="w-3 h-3 sm:w-4 sm:h-4 text-neon-blue" />
                    <span className="text-xs sm:text-sm font-medium text-neon-blue whitespace-nowrap">
                      AI Powered
                    </span>
                  </div>
                  <div className="flex items-center space-x-2 px-3 py-2 sm:px-4 sm:py-2 bg-neon-purple/10 rounded-full border border-neon-purple/30 backdrop-blur-sm hover:bg-neon-purple/20 transition-all duration-300">
                    <Shield className="w-3 h-3 sm:w-4 sm:h-4 text-neon-purple" />
                    <span className="text-xs sm:text-sm font-medium text-neon-purple whitespace-nowrap">
                      Offline Ready
                    </span>
                  </div>
                </div>
              </div>

              {/* Enhanced Status Banner */}
              <ClientOnly fallback={null}>
                {(!areWorkersReady() || workerError) && (
                  <div className="mb-8 relative">
                    <div
                      className={`absolute inset-0 rounded-2xl blur ${
                        workerError
                          ? "bg-gradient-to-r from-red-500/10 to-red-600/10"
                          : areWorkersReady()
                            ? "bg-gradient-to-r from-neon-green/10 to-green-400/10"
                            : "bg-gradient-to-r from-neon-yellow/10 to-neon-orange/10"
                      }`}
                    ></div>
                    <div
                      className={`relative p-6 bg-dark-800/60 backdrop-blur-xl rounded-2xl shadow-lg animate-slide-up border ${
                        workerError
                          ? "border-red-500/30"
                          : areWorkersReady()
                            ? "border-neon-green/30"
                            : "border-neon-yellow/30"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-3">
                          <div
                            className={`relative w-8 h-8 rounded-full flex items-center justify-center ${
                              workerError
                                ? "bg-gradient-to-r from-red-500 to-red-600"
                                : areWorkersReady()
                                  ? "bg-gradient-to-r from-neon-green to-green-400"
                                  : "bg-gradient-to-r from-neon-yellow to-neon-orange"
                            }`}
                          >
                            <div
                              className={`w-4 h-4 bg-white rounded-full ${
                                areWorkersReady() ? "" : "animate-pulse"
                              }`}
                            />
                            {!areWorkersReady() && !workerError && (
                              <div className="absolute inset-0 bg-gradient-to-r from-neon-yellow to-neon-orange rounded-full animate-ping opacity-75"></div>
                            )}
                          </div>
                          <div>
                            <h3
                              className={`font-semibold ${
                                workerError
                                  ? "text-red-400"
                                  : areWorkersReady()
                                    ? "text-neon-green"
                                    : "text-neon-yellow"
                              }`}
                            >
                              <ClientOnly fallback="Initializing AI Engine...">
                                {workerError
                                  ? "AI Engine Issue"
                                  : areWorkersReady()
                                    ? "AI Engine Ready"
                                    : "Initializing AI Engine..."}
                              </ClientOnly>
                            </h3>
                            <p className="text-sm text-gray-300">
                              <ClientOnly fallback="Loading speech processing capabilities...">
                                {workerError
                                  ? workerError
                                  : areWorkersReady()
                                    ? "All speech processing capabilities loaded successfully"
                                    : "Loading speech processing capabilities..."}
                              </ClientOnly>
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs text-gray-400 font-mono space-y-1">
                            <ClientOnly fallback="Loading...">
                              <div className="flex items-center space-x-2">
                                <span>STT:</span>
                                <span
                                  className={`font-semibold ${
                                    workerStatus.stt === "ready"
                                      ? "text-neon-green"
                                      : "text-neon-yellow"
                                  }`}
                                >
                                  {workerStatus.stt}
                                </span>
                              </div>
                              <div className="flex items-center space-x-2">
                                <span>TTS:</span>
                                <span
                                  className={`font-semibold ${
                                    workerStatus.tts === "ready"
                                      ? "text-neon-green"
                                      : "text-neon-yellow"
                                  }`}
                                >
                                  {workerStatus.tts}
                                </span>
                              </div>
                            </ClientOnly>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </ClientOnly>

              {/* Adaptive Layout - Changes based on conversation state */}
              {messages.length === 0 ? (
                /* Welcome/First Visit Layout - Centered Experience */
                <div className="max-w-4xl mx-auto">
                  <div className="text-center mb-12 space-y-6">
                    <div className="space-y-4">
                      <h1 className="text-4xl lg:text-6xl font-bold bg-gradient-to-r from-neon-blue via-neon-purple to-neon-cyan bg-clip-text text-transparent animate-gradient-flow">
                        AI Voice Assistant
                      </h1>
                      <p className="text-xl lg:text-2xl text-gray-300 max-w-2xl mx-auto">
                        Your intelligent offline-capable voice companion
                      </p>
                      <div className="flex items-center justify-center space-x-4 text-sm text-gray-400">
                        <div className="flex items-center space-x-2">
                          <div className="w-2 h-2 bg-neon-green rounded-full animate-pulse"></div>
                          <span>Works Offline</span>
                        </div>
                        <div className="flex items-center space-x-2">
                          <div className="w-2 h-2 bg-neon-blue rounded-full animate-pulse"></div>
                          <span>Real-time Processing</span>
                        </div>
                        <div className="flex items-center space-x-2">
                          <div className="w-2 h-2 bg-neon-purple rounded-full animate-pulse"></div>
                          <span>Privacy First</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Centered Voice Input */}
                  <div className="mb-12">
                    <ClientOnly
                      fallback={
                        <div className="card animate-pulse">
                          <div className="space-y-4">
                            <div className="h-6 bg-dark-700 rounded w-1/3 mx-auto"></div>
                            <div className="h-32 bg-dark-700 rounded"></div>
                          </div>
                        </div>
                      }
                    >
                      <SmartVoiceInput
                        onTranscription={(transcript: string) => {
                          setCurrentTranscript(transcript);
                          if (transcript.trim()) {
                            handleTranscript(transcript);
                          }
                        }}
                        onError={(error) => setError(error.message)}
                        isProcessing={isProcessing}
                        disabled={isSpeaking}
                        sttProcessAudio={processAudio}
                        sttStatus={workerStatus.stt}
                      />
                    </ClientOnly>
                  </div>

                  {/* Feature Highlights Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-12">
                    <div className="card-gradient text-center p-6 hover-lift">
                      <div className="w-16 h-16 bg-gradient-to-r from-neon-blue to-neon-purple rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg animate-cyber-glow">
                        <Mic className="w-8 h-8 text-white" />
                      </div>
                      <h3 className="text-lg font-semibold text-white mb-2">
                        Voice Recognition
                      </h3>
                      <p className="text-gray-400 text-sm">
                        Advanced speech-to-text processing with multiple
                        fallback modes
                      </p>
                    </div>

                    <div className="card-gradient text-center p-6 hover-lift">
                      <div className="w-16 h-16 bg-gradient-to-r from-neon-green to-neon-blue rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg animate-cyber-glow">
                        <Brain className="w-8 h-8 text-white" />
                      </div>
                      <h3 className="text-lg font-semibold text-white mb-2">
                        AI Processing
                      </h3>
                      <p className="text-gray-400 text-sm">
                        Intelligent responses powered by advanced language
                        models
                      </p>
                    </div>

                    <div className="card-gradient text-center p-6 hover-lift">
                      <div className="w-16 h-16 bg-gradient-to-r from-neon-orange to-neon-yellow rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg animate-cyber-glow">
                        <Headphones className="w-8 h-8 text-white" />
                      </div>
                      <h3 className="text-lg font-semibold text-white mb-2">
                        Natural Speech
                      </h3>
                      <p className="text-gray-400 text-sm">
                        High-quality text-to-speech synthesis for natural
                        conversations
                      </p>
                    </div>
                  </div>

                  {/* Quick Start Guide */}
                  <div className="card-gradient p-8">
                    <div className="text-center mb-6">
                      <div className="w-12 h-12 bg-gradient-to-r from-neon-orange to-neon-yellow rounded-xl flex items-center justify-center mx-auto mb-3 shadow-lg">
                        <Sparkles className="w-6 h-6 text-white" />
                      </div>
                      <h3 className="text-xl font-semibold text-white">
                        How to Get Started
                      </h3>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-center">
                      <div className="space-y-3">
                        <div className="w-10 h-10 bg-gradient-to-r from-cyan-500 to-blue-500 rounded-full flex items-center justify-center mx-auto font-bold text-white">
                          1
                        </div>
                        <h4 className="font-semibold text-neon-blue">
                          Click the Mic
                        </h4>
                        <p className="text-sm text-gray-400">
                          Tap the large microphone button above to start voice
                          input
                        </p>
                      </div>
                      <div className="space-y-3">
                        <div className="w-10 h-10 bg-gradient-to-r from-purple-500 to-pink-500 rounded-full flex items-center justify-center mx-auto font-bold text-white">
                          2
                        </div>
                        <h4 className="font-semibold text-neon-purple">
                          Speak Naturally
                        </h4>
                        <p className="text-sm text-gray-400">
                          Ask questions or give commands in natural language
                        </p>
                      </div>
                      <div className="space-y-3">
                        <div className="w-10 h-10 bg-gradient-to-r from-green-500 to-teal-500 rounded-full flex items-center justify-center mx-auto font-bold text-white">
                          3
                        </div>
                        <h4 className="font-semibold text-neon-green">
                          Get Responses
                        </h4>
                        <p className="text-sm text-gray-400">
                          Receive intelligent answers with optional voice
                          playback
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* Conversation Mode Layout - Split View */
                <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 sm:gap-6 lg:gap-8">
                  {/* Enhanced Main Chat Area */}
                  <div className="lg:col-span-3 space-y-6 sm:space-y-8">
                    {/* Smart Voice Input - Unified Experience */}
                    <ClientOnly
                      fallback={
                        <div className="card animate-pulse">
                          <div className="space-y-4">
                            <div className="h-6 bg-dark-700 rounded w-1/3"></div>
                            <div className="h-32 bg-dark-700 rounded"></div>
                          </div>
                        </div>
                      }
                    >
                      <SmartVoiceInput
                        onTranscription={(transcript: string) => {
                          setCurrentTranscript(transcript);
                          if (transcript.trim()) {
                            handleTranscript(transcript);
                          }
                        }}
                        onError={(error) => setError(error.message)}
                        isProcessing={isProcessing}
                        disabled={isSpeaking}
                        sttProcessAudio={processAudio}
                        sttStatus={workerStatus.stt}
                      />
                    </ClientOnly>

                    {/* Enhanced Status Section */}
                    <ClientOnly fallback={null}>
                      {(isProcessing ||
                        isSpeaking ||
                        currentTranscript ||
                        error) && (
                        <div className="card-gradient animate-slide-up relative overflow-hidden">
                          <div className="absolute inset-0 bg-gradient-to-r from-neon-blue/5 via-transparent to-neon-purple/5"></div>

                          <div className="relative z-10">
                            <h3 className="text-xl font-semibold text-white mb-6">
                              Processing Status
                            </h3>

                            <div className="space-y-6">
                              {isProcessing && (
                                <EnhancedLoading
                                  message="Processing your request"
                                  type="processing"
                                  className="py-8"
                                />
                              )}

                              {isSpeaking && (
                                <EnhancedLoading
                                  message="Speaking response"
                                  type="speaking"
                                  className="py-8"
                                />
                              )}

                              {currentTranscript && (
                                <div className="p-4 bg-neon-purple/10 backdrop-blur-sm rounded-xl border border-neon-purple/30">
                                  <div className="flex items-center space-x-2 mb-2">
                                    <div className="w-6 h-6 bg-neon-purple rounded-full flex items-center justify-center shadow-neon-purple">
                                      <span className="text-white text-xs font-bold">
                                        T
                                      </span>
                                    </div>
                                    <p className="text-sm font-medium text-neon-purple">
                                      Live Transcript
                                    </p>
                                  </div>
                                  <div className="text-sm text-gray-300 bg-dark-800/40 backdrop-blur-sm p-3 rounded-lg border border-dark-600/30">
                                    "{currentTranscript}"
                                  </div>
                                </div>
                              )}

                              {error && (
                                <div className="p-4 bg-red-500/10 backdrop-blur-sm rounded-xl border border-red-500/30">
                                  <div className="flex items-center space-x-3">
                                    <div className="w-8 h-8 bg-red-500 rounded-full flex items-center justify-center shadow-lg">
                                      <ClientOnly
                                        fallback={<div className="w-4 h-4" />}
                                      >
                                        <VolumeX className="w-4 h-4 text-white" />
                                      </ClientOnly>
                                    </div>
                                    <div>
                                      <p className="font-medium text-red-400">
                                        Error
                                      </p>
                                      <p className="text-sm text-gray-400">
                                        {error}
                                      </p>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </ClientOnly>

                    {/* Enhanced Conversation Area */}
                    <div className="card-gradient relative overflow-hidden">
                      <div className="absolute inset-0 bg-gradient-to-r from-neon-blue/5 via-transparent to-neon-purple/5"></div>

                      <div className="relative z-10">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 sm:mb-6 gap-3">
                          <div className="flex items-center space-x-3 min-w-0 flex-1">
                            <div className="w-8 h-8 sm:w-10 sm:h-10 bg-gradient-to-r from-neon-blue to-neon-purple rounded-xl flex items-center justify-center shadow-lg flex-shrink-0">
                              <ClientOnly
                                fallback={
                                  <div className="w-4 h-4 sm:w-6 sm:h-6" />
                                }
                              >
                                <MessageSquare className="w-4 h-4 sm:w-6 sm:h-6 text-white" />
                              </ClientOnly>
                            </div>
                            <div className="min-w-0 flex-1">
                              <h3 className="text-lg sm:text-xl font-semibold text-white truncate">
                                Conversation
                              </h3>
                              <p className="text-xs sm:text-sm text-gray-400">
                                AI-powered voice interactions
                              </p>
                            </div>
                          </div>
                          {messages.length > 0 && (
                            <div className="flex items-center space-x-2 flex-shrink-0">
                              <div className="text-xs sm:text-sm text-gray-400 bg-dark-800/40 backdrop-blur-sm px-3 py-1 rounded-full border border-dark-600/30">
                                {messages.length} message
                                {messages.length !== 1 ? "s" : ""}
                              </div>
                              <button
                                onClick={clearConversation}
                                className="p-2 rounded-lg bg-dark-800/40 border border-dark-600/30 text-gray-400 hover:text-red-400 hover:border-red-500/30 transition-all duration-200"
                                title="Clear conversation"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => setShowSettings(true)}
                                className="p-2 rounded-lg bg-dark-800/40 border border-dark-600/30 text-gray-400 hover:text-neon-blue hover:border-neon-blue/30 transition-all duration-200"
                                title="Settings"
                              >
                                <Settings className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </div>

                        {messages.length === 0 ? (
                          <div className="text-center py-8 sm:py-16">
                            <div className="relative">
                              <ClientOnly
                                fallback={
                                  <div className="w-16 h-16 sm:w-20 sm:h-20 mx-auto mb-6 bg-dark-700 rounded-full animate-pulse" />
                                }
                              >
                                <div className="relative mx-auto mb-6 sm:mb-8">
                                  {/* Main icon */}
                                  <div className="w-16 h-16 sm:w-20 sm:h-20 mx-auto bg-gradient-to-r from-neon-blue to-neon-purple rounded-full flex items-center justify-center shadow-xl animate-float">
                                    <MessageSquare className="w-8 h-8 sm:w-10 sm:h-10 text-white" />
                                    <div className="absolute inset-0 bg-gradient-to-r from-neon-blue to-neon-purple rounded-full animate-ping opacity-20"></div>
                                  </div>
                                  {/* Floating dots */}
                                  <div className="absolute -top-2 -left-2 sm:-top-3 sm:-left-3 w-3 h-3 sm:w-4 sm:h-4 bg-gradient-to-r from-neon-yellow to-neon-orange rounded-full animate-bounce shadow-lg"></div>
                                  <div className="absolute -bottom-2 -right-2 sm:-bottom-3 sm:-right-3 w-3 h-3 sm:w-4 sm:h-4 bg-gradient-to-r from-neon-green to-neon-blue rounded-full animate-bounce animate-delay-2 shadow-lg"></div>
                                  <div className="absolute top-1/2 -right-4 sm:-right-6 w-2 h-2 sm:w-3 sm:h-3 bg-gradient-to-r from-neon-purple to-neon-pink rounded-full animate-bounce animate-delay-4 shadow-lg"></div>
                                </div>
                              </ClientOnly>
                            </div>

                            <div className="mb-4 sm:mb-6">
                              <h4 className="text-xl sm:text-2xl font-bold text-gradient mb-2 sm:mb-3 font-cyber px-2">
                                Ready for Conversation!
                              </h4>
                              <p className="text-gray-400 text-sm sm:text-lg leading-relaxed max-w-md mx-auto px-4">
                                Your AI assistant is ready to chat. Use the
                                voice input above to start an intelligent
                                conversation.
                              </p>
                            </div>

                            {/* Feature highlights */}
                            <div className="grid grid-cols-1 xs:grid-cols-3 gap-3 sm:gap-4 mt-6 sm:mt-8 max-w-2xl mx-auto px-4">
                              <div className="feature-card p-3 sm:p-4 bg-gradient-to-br from-neon-green/10 to-neon-blue/10 rounded-xl border border-neon-green/30 backdrop-blur-sm hover:bg-neon-green/20 transition-all duration-300">
                                <div className="w-8 h-8 sm:w-12 sm:h-12 bg-gradient-to-r from-neon-green to-neon-blue rounded-lg flex items-center justify-center mx-auto mb-2 sm:mb-3 shadow-lg">
                                  <Shield className="w-4 h-4 sm:w-6 sm:h-6 text-white" />
                                </div>
                                <h5 className="font-semibold text-neon-green mb-1 text-xs sm:text-sm">
                                  Privacy First
                                </h5>
                                <p className="text-xs text-gray-400">
                                  Local processing
                                </p>
                              </div>

                              <div className="feature-card p-3 sm:p-4 bg-gradient-to-br from-neon-blue/10 to-neon-purple/10 rounded-xl border border-neon-blue/30 backdrop-blur-sm hover:bg-neon-blue/20 transition-all duration-300">
                                <div className="w-8 h-8 sm:w-12 sm:h-12 bg-gradient-to-r from-neon-blue to-neon-purple rounded-lg flex items-center justify-center mx-auto mb-2 sm:mb-3 shadow-lg">
                                  <Zap className="w-4 h-4 sm:w-6 sm:h-6 text-white" />
                                </div>
                                <h5 className="font-semibold text-neon-blue mb-1 text-xs sm:text-sm">
                                  Lightning Fast
                                </h5>
                                <p className="text-xs text-gray-400">
                                  Real-time responses
                                </p>
                              </div>

                              <div className="feature-card p-3 sm:p-4 bg-gradient-to-br from-neon-purple/10 to-neon-pink/10 rounded-xl border border-neon-purple/30 backdrop-blur-sm hover:bg-neon-purple/20 transition-all duration-300 xs:col-span-1 col-span-1">
                                <div className="w-8 h-8 sm:w-12 sm:h-12 bg-gradient-to-r from-neon-purple to-neon-pink rounded-lg flex items-center justify-center mx-auto mb-2 sm:mb-3 shadow-lg">
                                  <Brain className="w-4 h-4 sm:w-6 sm:h-6 text-white" />
                                </div>
                                <h5 className="font-semibold text-neon-purple mb-1 text-xs sm:text-sm">
                                  AI Powered
                                </h5>
                                <p className="text-xs text-gray-400">
                                  Smart conversations
                                </p>
                              </div>
                            </div>

                            {/* Call to action */}
                            <div className="mt-6 sm:mt-8 p-3 sm:p-4 bg-gradient-to-r from-neon-blue/10 via-neon-purple/10 to-neon-green/10 rounded-xl border border-neon-blue/30 backdrop-blur-sm mx-4">
                              <div className="flex flex-col xs:flex-row items-center justify-center space-y-2 xs:space-y-0 xs:space-x-3">
                                <div className="flex space-x-1">
                                  <div className="w-2 h-2 bg-neon-blue rounded-full animate-pulse"></div>
                                  <div className="w-2 h-2 bg-neon-purple rounded-full animate-pulse animate-delay-2"></div>
                                  <div className="w-2 h-2 bg-neon-green rounded-full animate-pulse animate-delay-4"></div>
                                </div>
                                <span className="text-xs sm:text-sm font-medium text-gray-300 text-center">
                                  Click the microphone above to begin
                                </span>
                                <ArrowRight className="w-3 h-3 sm:w-4 sm:h-4 text-neon-blue animate-bounce animate-delay-6" />
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2 max-h-96 overflow-y-auto scrollbar-thin scrollbar-thumb-neon-blue/30 scrollbar-track-dark-800 pr-2">
                            {messages.map((message, index) => (
                              <EnhancedMessage
                                key={message.id}
                                message={message}
                                onPlayAudio={async (text: string) => {
                                  try {
                                    setIsSpeaking(true);
                                    await synthesizeSpeech(text);
                                  } catch (error) {
                                    console.error(
                                      "Audio playback failed:",
                                      error,
                                    );
                                  } finally {
                                    setIsSpeaking(false);
                                  }
                                }}
                                onDelete={(id: string) => {
                                  setMessages((prev) =>
                                    prev.filter((m) => m.id !== id),
                                  );
                                }}
                                isPlaying={isSpeaking}
                                className={`animate-fade-in msg-delay-${
                                  index % 16
                                }`}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Enhanced Sidebar */}
                  <div className="lg:col-span-2 space-y-6 sm:space-y-8">
                    {/* Performance Metrics */}
                    <ClientOnly
                      fallback={
                        <div className="card-gradient animate-pulse">
                          <div className="h-6 bg-dark-700 rounded mb-4"></div>
                          <div className="space-y-3">
                            <div className="h-4 bg-dark-700 rounded"></div>
                            <div className="h-4 bg-dark-700 rounded w-3/4"></div>
                            <div className="h-4 bg-dark-700 rounded w-1/2"></div>
                          </div>
                        </div>
                      }
                    >
                      <div className="card-gradient hover-lift relative overflow-hidden">
                        {/* Background decoration */}
                        <div className="absolute top-0 right-0 w-24 h-24 bg-gradient-to-br from-neon-green/20 to-neon-blue/20 rounded-full -translate-y-12 translate-x-12 blur-xl"></div>
                        <div className="absolute inset-0 bg-gradient-to-r from-neon-green/5 via-transparent to-neon-blue/5"></div>

                        <div className="relative z-10">
                          <div className="flex items-center space-x-2 sm:space-x-3 mb-4 sm:mb-6">
                            <div className="w-8 h-8 sm:w-12 sm:h-12 bg-gradient-to-r from-neon-green to-neon-blue rounded-xl flex items-center justify-center shadow-lg animate-neon-pulse flex-shrink-0">
                              <ClientOnly
                                fallback={
                                  <div className="w-4 h-4 sm:w-6 sm:h-6" />
                                }
                              >
                                <Activity className="w-4 h-4 sm:w-6 sm:h-6 text-white" />
                              </ClientOnly>
                            </div>
                            <div className="min-w-0 flex-1">
                              <h3 className="text-base sm:text-lg font-semibold text-white truncate">
                                Performance
                              </h3>
                              <p className="text-xs sm:text-sm text-gray-400">
                                Real-time metrics
                              </p>
                            </div>
                          </div>
                          <PerformanceMetrics
                            metrics={metrics}
                            averageMetrics={averageMetrics}
                            isLoading={isProcessing}
                          />
                        </div>
                      </div>
                    </ClientOnly>

                    {/* Enhanced System Status */}
                    <div className="card-gradient hover-lift relative overflow-hidden">
                      {/* Background decoration */}
                      <div className="absolute top-0 right-0 w-24 h-24 bg-gradient-to-br from-neon-blue/20 to-neon-purple/20 rounded-full -translate-y-12 translate-x-12 blur-xl"></div>
                      <div className="absolute inset-0 bg-gradient-to-r from-neon-blue/5 via-transparent to-neon-purple/5"></div>

                      <div className="relative z-10">
                        <div className="flex items-center space-x-3 mb-6">
                          <div className="w-12 h-12 bg-gradient-to-r from-neon-blue to-neon-purple rounded-xl flex items-center justify-center shadow-lg animate-cyber-glow">
                            <ClientOnly fallback={<div className="w-6 h-6" />}>
                              <Cpu className="w-6 h-6 text-white" />
                            </ClientOnly>
                          </div>
                          <div>
                            <h3 className="text-lg font-semibold text-white">
                              System Status
                            </h3>
                            <p className="text-sm text-gray-400">
                              Component health
                            </p>
                          </div>
                        </div>

                        <div className="space-y-3">
                          {/* Voice Recording Status */}
                          <div className="feature-card p-3 bg-gradient-to-r from-neon-green/10 to-neon-blue/10 rounded-xl border border-neon-green/30 backdrop-blur-sm hover:bg-neon-green/20 transition-all duration-300">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-3">
                                <div className="w-8 h-8 bg-neon-green rounded-lg flex items-center justify-center shadow-lg">
                                  <Mic className="w-4 h-4 text-white" />
                                </div>
                                <span className="font-medium text-neon-green">
                                  Voice Recording
                                </span>
                              </div>
                              <div className="status-badge px-2 py-1 bg-neon-green/20 rounded-full border border-neon-green/30">
                                <span className="text-xs font-semibold text-neon-green">
                                  READY
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Speech-to-Text Status */}
                          <ClientOnly
                            fallback={
                              <div className="feature-card p-3 bg-gradient-to-r from-dark-800/40 to-dark-700/40 rounded-xl border border-dark-600/30 backdrop-blur-sm">
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center space-x-3">
                                    <div className="w-8 h-8 bg-dark-600 rounded-lg flex items-center justify-center animate-pulse">
                                      <div className="w-4 h-4 bg-gray-500 rounded-full" />
                                    </div>
                                    <span className="font-medium text-gray-500">
                                      Speech-to-Text
                                    </span>
                                  </div>
                                  <div className="status-badge px-2 py-1 bg-dark-700 rounded-full border border-dark-600">
                                    <span className="text-xs font-semibold text-gray-500">
                                      LOADING
                                    </span>
                                  </div>
                                </div>
                              </div>
                            }
                          >
                            <div
                              className={`feature-card p-3 rounded-xl border backdrop-blur-sm transition-all duration-300 ${
                                workerStatus.stt === "ready"
                                  ? "bg-gradient-to-r from-neon-green/10 to-neon-blue/10 border-neon-green/30 hover:bg-neon-green/20"
                                  : "bg-gradient-to-r from-neon-yellow/10 to-neon-orange/10 border-neon-yellow/30 hover:bg-neon-yellow/20"
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <div className="flex items-center space-x-3">
                                  <div
                                    className={`w-8 h-8 rounded-lg flex items-center justify-center shadow-lg ${
                                      workerStatus.stt === "ready"
                                        ? "bg-neon-green"
                                        : "bg-neon-yellow"
                                    }`}
                                  >
                                    <Brain className="w-4 h-4 text-white" />
                                  </div>
                                  <span
                                    className={`font-medium ${
                                      workerStatus.stt === "ready"
                                        ? "text-neon-green"
                                        : "text-neon-yellow"
                                    }`}
                                  >
                                    Speech-to-Text
                                  </span>
                                </div>
                                <div
                                  className={`status-badge px-2 py-1 rounded-full border ${
                                    workerStatus.stt === "ready"
                                      ? "bg-neon-green/20 border-neon-green/30"
                                      : "bg-neon-yellow/20 border-neon-yellow/30"
                                  }`}
                                >
                                  <span
                                    className={`text-xs font-semibold ${
                                      workerStatus.stt === "ready"
                                        ? "text-neon-green"
                                        : "text-neon-yellow"
                                    }`}
                                  >
                                    {workerStatus.stt === "ready"
                                      ? "READY"
                                      : "LOADING"}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </ClientOnly>

                          {/* AI Connection Status */}
                          <div
                            className={`feature-card p-3 rounded-xl border backdrop-blur-sm transition-all duration-300 ${
                              isOnline
                                ? "bg-gradient-to-r from-neon-green/10 to-neon-blue/10 border-neon-green/30 hover:bg-neon-green/20"
                                : "bg-gradient-to-r from-red-500/10 to-red-400/10 border-red-500/30 hover:bg-red-500/20"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-3">
                                <div
                                  className={`w-8 h-8 rounded-lg flex items-center justify-center shadow-lg ${
                                    isOnline ? "bg-neon-green" : "bg-red-500"
                                  }`}
                                >
                                  {isOnline ? (
                                    <Wifi className="w-4 h-4 text-white" />
                                  ) : (
                                    <WifiOff className="w-4 h-4 text-white" />
                                  )}
                                </div>
                                <span
                                  className={`font-medium ${
                                    isOnline
                                      ? "text-neon-green"
                                      : "text-red-400"
                                  }`}
                                >
                                  AI Connection
                                </span>
                              </div>
                              <div
                                className={`status-badge px-2 py-1 rounded-full border ${
                                  isOnline
                                    ? "bg-neon-green/20 border-neon-green/30"
                                    : "bg-red-500/20 border-red-500/30"
                                }`}
                              >
                                <span
                                  className={`text-xs font-semibold ${
                                    isOnline
                                      ? "text-neon-green"
                                      : "text-red-400"
                                  }`}
                                >
                                  {isOnline ? "ONLINE" : "OFFLINE"}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Text-to-Speech Status */}
                          <ClientOnly
                            fallback={
                              <div className="feature-card p-3 bg-gradient-to-r from-dark-800/40 to-dark-700/40 rounded-xl border border-dark-600/30 backdrop-blur-sm">
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center space-x-3">
                                    <div className="w-8 h-8 bg-dark-600 rounded-lg flex items-center justify-center animate-pulse">
                                      <div className="w-4 h-4 bg-gray-500 rounded-full" />
                                    </div>
                                    <span className="font-medium text-gray-500">
                                      Text-to-Speech
                                    </span>
                                  </div>
                                  <div className="status-badge px-2 py-1 bg-dark-700 rounded-full border border-dark-600">
                                    <span className="text-xs font-semibold text-gray-500">
                                      LOADING
                                    </span>
                                  </div>
                                </div>
                              </div>
                            }
                          >
                            <div
                              className={`feature-card p-3 rounded-xl border backdrop-blur-sm transition-all duration-300 ${
                                workerStatus.tts === "ready"
                                  ? "bg-gradient-to-r from-neon-green/10 to-neon-blue/10 border-neon-green/30 hover:bg-neon-green/20"
                                  : "bg-gradient-to-r from-neon-yellow/10 to-neon-orange/10 border-neon-yellow/30 hover:bg-neon-yellow/20"
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <div className="flex items-center space-x-3">
                                  <div
                                    className={`w-8 h-8 rounded-lg flex items-center justify-center shadow-lg ${
                                      workerStatus.tts === "ready"
                                        ? "bg-neon-green"
                                        : "bg-neon-yellow"
                                    }`}
                                  >
                                    <Headphones className="w-4 h-4 text-white" />
                                  </div>
                                  <span
                                    className={`font-medium ${
                                      workerStatus.tts === "ready"
                                        ? "text-neon-green"
                                        : "text-neon-yellow"
                                    }`}
                                  >
                                    Text-to-Speech
                                  </span>
                                </div>
                                <div
                                  className={`status-badge px-2 py-1 rounded-full border ${
                                    workerStatus.tts === "ready"
                                      ? "bg-neon-green/20 border-neon-green/30"
                                      : "bg-neon-yellow/20 border-neon-yellow/30"
                                  }`}
                                >
                                  <span
                                    className={`text-xs font-semibold ${
                                      workerStatus.tts === "ready"
                                        ? "text-neon-green"
                                        : "text-neon-yellow"
                                    }`}
                                  >
                                    {workerStatus.tts === "ready"
                                      ? "READY"
                                      : "LOADING"}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </ClientOnly>
                        </div>
                      </div>
                    </div>

                    {/* Enhanced Help Section */}
                    <div className="card-gradient relative overflow-hidden">
                      {/* Decorative background elements */}
                      <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-br from-neon-orange/20 to-neon-yellow/20 rounded-full -translate-y-16 translate-x-16 blur-xl"></div>
                      <div className="absolute bottom-0 left-0 w-24 h-24 bg-gradient-to-tr from-neon-yellow/20 to-neon-orange/20 rounded-full translate-y-12 -translate-x-12 blur-xl"></div>
                      <div className="absolute inset-0 bg-gradient-to-r from-neon-orange/5 via-transparent to-neon-yellow/5"></div>

                      <div className="relative z-10">
                        <div className="flex items-center justify-between mb-6">
                          <div className="flex items-center space-x-3">
                            <div className="w-12 h-12 bg-gradient-to-r from-neon-orange to-neon-yellow rounded-xl flex items-center justify-center shadow-lg animate-cyber-glow">
                              <Sparkles className="w-6 h-6 text-white" />
                            </div>
                            <div>
                              <h3 className="text-xl font-semibold text-white">
                                Getting Started
                              </h3>
                              <p className="text-sm text-gray-400">
                                Master your AI voice assistant
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center space-x-2 px-3 py-1 bg-gradient-to-r from-neon-green/20 to-neon-blue/20 rounded-full border border-neon-green/30 backdrop-blur-sm">
                            <div className="w-2 h-2 bg-neon-green rounded-full animate-pulse shadow-neon-green"></div>
                            <span className="text-xs font-medium text-neon-green">
                              OFFLINE READY
                            </span>
                          </div>
                        </div>

                        {/* Streamlined Content for Desktop */}
                        <div className="space-y-4">
                          {/* Quick Tutorial - Horizontal Layout for Desktop */}
                          <div className="bg-gradient-to-br from-neon-blue/10 to-neon-purple/10 p-4 rounded-xl border border-neon-blue/30 backdrop-blur-sm">
                            <h4 className="font-semibold text-neon-blue mb-3 flex items-center">
                              <PlayCircle className="w-5 h-5 mr-2" />
                              Quick Tutorial
                            </h4>

                            <div className="space-y-2">
                              {[
                                {
                                  step: "1",
                                  title: "Start Recording",
                                  description: "Click the microphone button",
                                  icon: <Mic className="w-4 h-4" />,
                                  color: "bg-neon-blue",
                                },
                                {
                                  step: "2",
                                  title: "Speak Naturally",
                                  description: "Talk clearly into microphone",
                                  icon: <Volume2 className="w-4 h-4" />,
                                  color: "bg-neon-green",
                                },
                                {
                                  step: "3",
                                  title: "AI Processing",
                                  description: "Voice becomes text instantly",
                                  icon: <Brain className="w-4 h-4" />,
                                  color: "bg-neon-purple",
                                },
                                {
                                  step: "4",
                                  title: "Listen & Learn",
                                  description: "Hear intelligent response",
                                  icon: <Headphones className="w-4 h-4" />,
                                  color: "bg-neon-orange",
                                },
                              ].map(
                                ({ step, title, description, icon, color }) => (
                                  <div key={step} className="group">
                                    <div className="flex items-center space-x-3 p-2 bg-dark-800/40 backdrop-blur-sm rounded-lg border border-dark-600/30 hover:border-neon-blue/30 transition-all duration-200 hover:bg-dark-700/40">
                                      <div
                                        className={`w-6 h-6 ${color} rounded-lg flex items-center justify-center text-white text-xs font-bold transition-transform group-hover:scale-110 shadow-lg flex-shrink-0`}
                                      >
                                        {step}
                                      </div>
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-center space-x-2 mb-1">
                                          <div className="text-gray-400 flex-shrink-0">
                                            {icon}
                                          </div>
                                          <span className="font-medium text-white text-sm">
                                            {title}
                                          </span>
                                        </div>
                                        <p className="text-xs text-gray-400 leading-tight">
                                          {description}
                                        </p>
                                      </div>
                                    </div>
                                  </div>
                                ),
                              )}
                            </div>
                          </div>

                          {/* Pro Tips - Horizontal Layout */}
                          <div className="bg-gradient-to-br from-neon-green/10 to-neon-blue/10 p-4 rounded-xl border border-neon-green/30 backdrop-blur-sm">
                            <h4 className="font-semibold text-neon-green mb-3 flex items-center">
                              <CheckCircle className="w-5 h-5 mr-2" />
                              Pro Tips
                            </h4>
                            <div className="space-y-2">
                              {[
                                "Speak clearly at normal pace",
                                "Use real-time for instant feedback",
                                "Recording mode for longer messages",
                                "Check microphone permissions",
                              ].map((tip, index) => (
                                <div
                                  key={index}
                                  className="flex items-center space-x-2 p-2 bg-dark-800/40 backdrop-blur-sm rounded-lg border border-dark-600/30"
                                >
                                  <div className="w-4 h-4 bg-neon-green rounded-full flex items-center justify-center flex-shrink-0 shadow-lg">
                                    <CheckCircle className="w-2.5 h-2.5 text-white" />
                                  </div>
                                  <p className="text-xs text-gray-300">{tip}</p>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Key Features - Horizontal Grid */}
                          <div className="bg-gradient-to-br from-neon-purple/10 to-neon-pink/10 p-4 rounded-xl border border-neon-purple/30 backdrop-blur-sm">
                            <h4 className="font-semibold text-neon-purple mb-3 flex items-center">
                              <Star className="w-5 h-5 mr-2" />
                              Key Features
                            </h4>
                            <div className="grid grid-cols-2 gap-2">
                              {[
                                {
                                  icon: <Shield className="w-4 h-4" />,
                                  text: "Privacy First",
                                  color: "text-neon-green",
                                },
                                {
                                  icon: <Zap className="w-4 h-4" />,
                                  text: "Lightning Fast",
                                  color: "text-neon-yellow",
                                },
                                {
                                  icon: <Cpu className="w-4 h-4" />,
                                  text: "AI Powered",
                                  color: "text-neon-blue",
                                },
                                {
                                  icon: <WifiOff className="w-4 h-4" />,
                                  text: "Works Offline",
                                  color: "text-neon-purple",
                                },
                              ].map(({ icon, text, color }, index) => (
                                <div
                                  key={index}
                                  className="flex items-center space-x-2 p-2 bg-dark-800/40 backdrop-blur-sm rounded-lg border border-dark-600/30"
                                >
                                  <div className={`${color} flex-shrink-0`}>
                                    {icon}
                                  </div>
                                  <span className="text-xs font-medium text-gray-300">
                                    {text}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>

                        {/* Compact Info Banner */}
                        <div className="mt-4 p-3 bg-gradient-to-r from-neon-blue/10 via-neon-purple/10 to-neon-green/10 border border-neon-blue/30 rounded-xl backdrop-blur-sm">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center space-x-3">
                              <div className="w-8 h-8 bg-gradient-to-r from-neon-blue to-neon-purple rounded-lg flex items-center justify-center shadow-lg">
                                <Shield className="w-4 h-4 text-white" />
                              </div>
                              <div>
                                <div className="font-semibold text-white text-sm">
                                  Privacy Protected
                                </div>
                                <div className="text-xs text-gray-400">
                                  Local processing only
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center space-x-2">
                              <div className="w-2 h-2 bg-neon-green rounded-full animate-pulse shadow-neon-green"></div>
                              <span className="text-xs font-medium text-neon-green">
                                SECURE
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </main>

            {/* Settings Panel Modal */}
            <ClientOnly fallback={null}>
              <SettingsPanel
                isOpen={showSettings}
                onClose={() => setShowSettings(false)}
              />
            </ClientOnly>

            {/* Onboarding for first-time users */}
            <ClientOnly fallback={null}>
              <OnboardingExperience
                isOpen={showOnboarding}
                onComplete={handleOnboardingComplete}
                onSkip={handleOnboardingComplete}
              />
            </ClientOnly>

            {/* Offline indicator */}
            <ClientOnly fallback={null}>
              <OfflineIndicator className="fixed bottom-4 left-4 z-40" />
            </ClientOnly>
          </div>
        </AccessibilityEnhancement>
      </HydrationSafe>
    </>
  );
}
