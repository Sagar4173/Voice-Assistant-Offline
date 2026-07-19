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
  Headphones,
  Brain,
  Sparkles,
  ArrowRight,
  Square,
  Activity,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import SmartVoiceInput from "@/components/SmartVoiceInput";
import ClientOnly from "@/components/ClientOnly";
import HydrationSafe from "@/components/HydrationSafe";
import EnhancedHeader from "@/components/EnhancedHeader";
import EnhancedMessage from "@/components/EnhancedMessage";
import { useWebWorkers } from "@/hooks/useWebWorkers";
import { useLocalLLM } from "@/hooks/useLocalLLM";
import { ttsEngine } from "@/utils/ttsEngine";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import {
  ConversationMessage,
  PerformanceMetrics as IPerformanceMetrics,
} from "@/types";
import { performanceTracker } from "@/utils/performanceTracker";
import { sendStreamingMessage } from "@/utils/sendStreamingMessage";
import { queueChatRequest, processOfflineQueue } from "@/utils/offlineQueue";
import AccessibilityEnhancement from "@/components/AccessibilityEnhancement";
import SettingsPanel from "@/components/SettingsPanel";
import OnboardingExperience from "@/components/OnboardingExperience";
import OfflineIndicator from "@/components/OfflineIndicator";
import PerformanceMetricsComponent from "@/components/PerformanceMetrics";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import ErrorBoundary from "@/components/ErrorBoundary";

export default function Home() {
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [currentTranscript, setCurrentTranscript] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [metrics, setMetrics] = useState<IPerformanceMetrics | null>(null);
  const [averageMetrics, setAverageMetrics] =
    useState<IPerformanceMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [textInput, setTextInput] = useState("");

  const [showSettings, setShowSettings] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showMetrics, setShowMetrics] = useState(false);

  // Use a ref for message ID counter to avoid hydration issues
  const messageIdCounter = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Persist messages to localStorage
  const STORAGE_KEY = "voice-assistant-messages";

  // Load messages from localStorage on mount (client-side only)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed: ConversationMessage[] = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const validMessages = parsed.filter(
            (m) => m && typeof m.id === "string" && m.id.startsWith("msg-") && m.type && m.content
          );
          if (validMessages.length > 0) {
            setMessages(validMessages);
            const maxId = validMessages.reduce((max, m) => {
              const num = parseInt(m.id.replace("msg-", ""), 10);
              return isNaN(num) ? max : Math.max(max, num);
            }, 0);
            messageIdCounter.current = maxId;
          }
        }
      }
    } catch (e) {
      console.warn("Failed to load saved messages:", e);
    }
  }, []);

  // Save messages to localStorage whenever they change
  useEffect(() => {
    try {
      if (messages.length > 0) {
        const toSave = messages.slice(-50);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "QuotaExceededError") {
        console.warn("localStorage quota exceeded — clearing old messages");
        localStorage.removeItem(STORAGE_KEY);
      } else {
        console.warn("Failed to save messages:", e);
      }
    }
  }, [messages]);

  const {
    status: workerStatus,
    processAudio,
    areWorkersReady,
    error: workerError,
    sttDownloadProgress,
    sttModelStatus,
  } = useWebWorkers({
    onError: (err) => setError(err.message),
  });

  const { isOnline } = useOfflineStatus();
  const { preferences, updatePreference } = useUserPreferences();
  const localLLM = useLocalLLM();

  // Start loading local LLM in background on mount
  useEffect(() => {
    localLLM.startLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stop speaking and reset state
  const handleStopSpeaking = useCallback(() => {
    ttsEngine.stop();
    setIsSpeaking(false);
  }, []);

  // Add a message to the conversation
  const addMessage = useCallback(
    (type: "user" | "assistant", content: string) => {
      const message: ConversationMessage = {
        id: `msg-${++messageIdCounter.current}`,
        type,
        content,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, message]);
      return message;
    },
    [],
  );

  // Update last assistant message's content (used for streaming)
  const updateLastAssistantMessage = useCallback((content: string) => {
    setMessages((prev) => {
      const updated = [...prev];
      for (let i = updated.length - 1; i >= 0; i--) {
        if (updated[i].type === "assistant") {
          updated[i] = { ...updated[i], content };
          break;
        }
      }
      return updated;
    });
  }, []);

  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  // Handle speech transcript processing
  const handleTranscript = useCallback(
    async (transcript: string) => {
      // Filter Whisper noise artifacts before processing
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
        let apiCallLatency: number | undefined;

        const currentMessages = messagesRef.current;
        const conversationHistory = currentMessages.slice(-10).map((msg) => ({
          role: msg.type === "user" ? "user" as const : "assistant" as const,
          content: msg.content,
        }));

        let streamingSucceeded = false;

        if (isOnline) {
          // Try streaming SSE first
          try {
            let streamedText = "";
            addMessage("assistant", "");
            const streamPromise = new Promise<void>((resolve, reject) => {
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 30000);

              sendStreamingMessage(
                transcript,
                conversationHistory,
                {
                  onToken: (text) => {
                    streamedText += text;
                    updateLastAssistantMessage(streamedText);
                  },
                  onDone: (fullText) => {
                    clearTimeout(timeoutId);
                    streamedText = fullText;
                    resolve();
                  },
                  onError: (err) => {
                    clearTimeout(timeoutId);
                    reject(err);
                  },
                },
                controller.signal,
              );
            });

            await streamPromise;
            apiResponse = { message: streamedText };
            apiCallLatency = performanceTracker.endTimer("api-call");
            streamingSucceeded = true;
          } catch (streamErr) {
            // Streaming failed — remove the empty placeholder and fall back to non-streaming
            setMessages((prev) => prev.slice(0, -1));

            // Fall back to non-streaming /api/chat
            try {
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 30000);
              const response = await fetch("/api/chat", {
                signal: controller.signal,
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  message: transcript,
                  conversationHistory,
                }),
              });
              clearTimeout(timeoutId);

              if (!response.ok) {
                const errBody = await response.json().catch(() => ({}));
                const errMsg =
                  errBody.message || `API request failed: ${response.statusText}`;

                if (response.status >= 500) {
                  if (localLLM.isAvailable) {
                    try {
                      const llmResult = await localLLM.generateResponse(transcript, conversationHistory);
                      apiResponse = { message: llmResult };
                      apiCallLatency = performanceTracker.endTimer("api-call");
                    } catch (llmErr) {
                      console.warn("Local LLM fallback failed:", llmErr);
                    }
                  }
                  if (!apiResponse) {
                    queueChatRequest(transcript, conversationHistory);
                    apiCallLatency = performanceTracker.endTimer("api-call");
                    throw new Error(
                      "AI service temporarily unavailable. Request queued for retry.",
                    );
                  }
                } else {
                  apiCallLatency = performanceTracker.endTimer("api-call");
                  throw new Error(errMsg);
                }
              } else {
                apiResponse = await response.json();
                apiCallLatency = performanceTracker.endTimer("api-call");
              }
            } catch (fallbackErr) {
              if (fallbackErr instanceof Error && fallbackErr.message) {
                if (fallbackErr.name === "AbortError") {
                  apiCallLatency = performanceTracker.endTimer("api-call");
                  throw new Error("Request timed out. Please try again.");
                }
                if (
                  apiCallLatency === undefined &&
                  (fallbackErr instanceof TypeError || fallbackErr.name === "TypeError")
                ) {
                  if (localLLM.isAvailable) {
                    try {
                      apiResponse = await localLLM.generateResponse(transcript, conversationHistory);
                      apiCallLatency = performanceTracker.endTimer("api-call");
                    } catch (llmErr) {
                      console.warn("Local LLM failed, queuing request:", llmErr);
                    }
                  }
                  if (!apiResponse) {
                    queueChatRequest(transcript, conversationHistory);
                    apiCallLatency = performanceTracker.endTimer("api-call");
                    throw new Error(
                      "Unable to reach AI service. Request queued for when connection is restored.",
                    );
                  }
                  apiCallLatency = performanceTracker.endTimer("api-call");
                }
                if (!apiResponse) throw fallbackErr;
              }
              apiCallLatency = performanceTracker.endTimer("api-call");
              if (!apiResponse) throw fallbackErr;
            }
          }
        } else {
          // Offline — try local LLM first
          if (localLLM.isAvailable) {
            try {
              apiResponse = await localLLM.generateResponse(transcript, conversationHistory);
              apiCallLatency = performanceTracker.endTimer("api-call");
            } catch (llmErr) {
              console.warn("Local LLM failed, queuing request:", llmErr);
              queueChatRequest(transcript, conversationHistory);
              apiCallLatency = performanceTracker.endTimer("api-call");
              throw new Error(
                "Currently offline. Request queued for when connection is restored.",
              );
            }
          } else {
            queueChatRequest(transcript, conversationHistory);

            apiCallLatency = performanceTracker.endTimer("api-call");
            throw new Error(
              "Currently offline. Request queued for when connection is restored.",
            );
          }
        }

        const responseText = apiResponse.message;

        // Streaming already added the message via updateLastAssistantMessage,
        // so skip the duplicate for that path.
        if (!streamingSucceeded) {
          addMessage("assistant", responseText);
        }

        // Step 2: Text-to-Speech
        setIsSpeaking(true);
        performanceTracker.startTimer("tts-processing");

        try {
          await ttsEngine.initialize();
          await ttsEngine.synthesize(responseText, {
            volume: preferences.voiceVolume,
          });
          const ttsLatency = performanceTracker.endTimer("tts-processing");

          const totalLatency = performanceTracker.endTimer("total-pipeline");
          const newMetrics: IPerformanceMetrics = {
            sttLatency: 0,
            apiCallLatency: apiCallLatency ?? 0,
            ttsLatency,
            totalLatency,
            timestamp: Date.now(),
          };

          setMetrics(newMetrics);

          setAverageMetrics((prev) => {
            if (!prev) return newMetrics;
            const alpha = 0.3;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addMessage, isOnline, preferences.voiceVolume, localLLM.isAvailable],
  );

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

    return () => {
      window.removeEventListener(
        "queued-chat-response",
        handleQueuedResponse as EventListener,
      );
      window.removeEventListener(
        "offline-queue-processed",
        handleQueueProcessed as EventListener,
      );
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

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    if (messagesEndRef.current) {
      const container = messagesEndRef.current;
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, isProcessing]);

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

  useKeyboardShortcuts({
    "Space": () => textareaRef.current?.focus(),
    "Escape": () => {
      if (isSpeaking) handleStopSpeaking();
      if (error) setError(null);
    },
    "Ctrl+Enter": () => {
      const val = textInput.trim();
      if (val && !isProcessing) {
        setTextInput("");
        handleTranscript(val);
      }
    },
    "Ctrl+k": () => textareaRef.current?.focus(),
    "m": () => {
      updatePreference("voiceVolume", preferences.voiceVolume > 0 ? 0 : 0.8);
    },
  });

  // Memoized onPlayAudio and onDelete for EnhancedMessage's React.memo
  const handlePlayAudio = useCallback(async (text: string) => {
    try {
      setIsSpeaking(true);
      await ttsEngine.initialize();
      await ttsEngine.synthesize(text, {
        volume: preferences.voiceVolume,
      });
    } catch (error) {
      console.error("Audio playback failed:", error);
    } finally {
      setIsSpeaking(false);
    }
  }, [preferences.voiceVolume]);

  const handleDeleteMessage = useCallback((id: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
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
            {/* Cyberpunk Floating Particles Background */}
            <div className="fixed inset-0 pointer-events-none z-0">
              {/* Primary Neon Blue Particles */}
              <div className="particle-blue particle-size-lg particle-pos-1 particle-delay-1 particle-duration-normal" />
              <div className="particle-blue particle-size-md particle-pos-5 particle-delay-3 particle-duration-slow" />
              <div className="particle-blue particle-size-sm particle-pos-9 particle-delay-5 particle-duration-fast" />
              <div className="particle-blue particle-size-xl particle-pos-13 particle-delay-2 particle-duration-slower" />
              <div className="particle-blue particle-size-md particle-pos-17 particle-delay-4 particle-duration-normal" />
              <div className="particle-blue particle-size-sm particle-pos-21 particle-delay-6 particle-duration-slow" />

              {/* Purple Floating Orbs */}
              <div className="particle-purple particle-size-sm particle-pos-4 particle-delay-2 particle-duration-normal" />
              <div className="particle-purple particle-size-xs particle-pos-8 particle-delay-4 particle-duration-slow" />
              <div className="particle-purple particle-size-md particle-pos-12 particle-delay-6 particle-duration-fast" />
              <div className="particle-purple particle-size-sm particle-pos-16 particle-delay-1 particle-duration-slower" />
              <div className="particle-purple particle-size-xs particle-pos-20 particle-delay-8 particle-duration-normal" />

              {/* Green Energy Particles */}
              <div className="particle-green particle-size-md particle-pos-14 particle-delay-3 particle-duration-normal" />
              <div className="particle-green particle-size-sm particle-pos-18 particle-delay-5 particle-duration-slow" />
              <div className="particle-green particle-size-lg particle-pos-22 particle-delay-7 particle-duration-fast" />
              <div className="particle-green particle-size-md particle-pos-2 particle-delay-1 particle-duration-slower" />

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
              <ErrorBoundary>
              {/* Hero Section — only in welcome mode */}
              {messages.length === 0 && (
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
              )}

              {/* Enhanced Status Banner — only in welcome mode */}
              <ClientOnly fallback={null}>
                {messages.length === 0 &&
                  (!areWorkersReady() || workerError) && (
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
                              {sttDownloadProgress > 0 && sttDownloadProgress < 1 && (
                                <div className="mt-3">
                                  <div className="flex justify-between text-xs text-gray-400 mb-1">
                                    <span>Downloading speech model...</span>
                                    <span>{Math.round(sttDownloadProgress * 100)}%</span>
                                  </div>
                                  <div className="w-full bg-dark-700 rounded-full h-2">
                                    <div
                                      className="h-2 rounded-full bg-neon-blue transition-all duration-300"
                                      style={{ width: `${Math.round(sttDownloadProgress * 100)}%` }}
                                    />
                                  </div>
                                </div>
                              )}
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

                  {/* Or type directly — welcome CTA */}
                  <div className="mb-12">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const val = textInput.trim();
                        if (val && !isProcessing) {
                          setTextInput("");
                          handleTranscript(val);
                        }
                      }}
                      className="max-w-2xl mx-auto"
                    >
                      <div className="relative group">
                        <input
                          type="text"
                          value={textInput}
                          onChange={(e) => setTextInput(e.target.value)}
                          placeholder="Or type a message here..."
                          disabled={isProcessing}
                          className="w-full px-5 py-4 bg-dark-800/60 backdrop-blur-xl border border-dark-600/50 rounded-2xl text-white placeholder-gray-500 focus:outline-none focus:border-neon-blue/50 focus:ring-2 focus:ring-neon-blue/20 transition-all duration-300 pr-14 text-base"
                        />
                        <button
                          type="submit"
                          disabled={isProcessing || !textInput.trim()}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-2.5 bg-gradient-to-r from-neon-blue to-neon-purple rounded-xl text-white disabled:opacity-30 hover:scale-105 transition-all duration-200 shadow-lg disabled:hover:scale-100"
                        >
                          <ArrowRight className="w-5 h-5" />
                        </button>
                      </div>
                    </form>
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
                /* ========================================================
                   CONVERSATION MODE — Chat-focused full-width layout
                   ======================================================== */
                <div
                  className="max-w-5xl mx-auto flex flex-col"
                  style={{ height: "calc(100vh - 100px)" }}
                >
                  {/* Compact status bar */}
                  <div className="flex items-center justify-between gap-3 mb-3 flex-shrink-0">
                    <div className="flex items-center space-x-2">
                      <div className="w-8 h-8 bg-gradient-to-r from-neon-blue to-neon-purple rounded-lg flex items-center justify-center shadow-lg">
                        <MessageSquare className="w-4 h-4 text-white" />
                      </div>
                      <h2 className="text-lg font-semibold text-white">
                        Conversation
                      </h2>
                      <span className="text-xs text-gray-500 bg-dark-800/40 px-2 py-0.5 rounded-full border border-dark-600/30">
                        {messages.length} msg{messages.length !== 1 ? "s" : ""}
                      </span>
                    </div>
                    <ClientOnly fallback={null}>
                      <div className="flex items-center gap-2">
                        <div
                          className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium backdrop-blur-sm border ${
                            workerStatus.stt === "ready"
                              ? "bg-neon-green/10 border-neon-green/30 text-neon-green"
                              : "bg-neon-yellow/10 border-neon-yellow/30 text-neon-yellow"
                          }`}
                        >
                          <div
                            className={`w-1.5 h-1.5 rounded-full ${
                              workerStatus.stt === "ready"
                                ? "bg-neon-green"
                                : "bg-neon-yellow animate-pulse"
                            }`}
                          />
                          <span>STT</span>
                        </div>
                        <div
                          className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium backdrop-blur-sm border ${
                            isOnline
                              ? "bg-neon-green/10 border-neon-green/30 text-neon-green"
                              : "bg-red-500/10 border-red-500/30 text-red-400"
                          }`}
                        >
                          <div
                            className={`w-1.5 h-1.5 rounded-full ${
                              isOnline ? "bg-neon-green" : "bg-red-500"
                            }`}
                          />
                          <span>{isOnline ? "Online" : "Offline"}</span>
                        </div>
                        {metrics && (
                          <button
                            onClick={() => setShowMetrics(!showMetrics)}
                            className={`hidden sm:flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium backdrop-blur-sm border transition-all duration-200 ${
                              showMetrics
                                ? "bg-neon-green/15 border-neon-green/40 text-neon-green"
                                : "text-gray-400 bg-dark-800/40 border-dark-600/30 hover:border-neon-green/30 hover:text-neon-green"
                            }`}
                            title={
                              showMetrics
                                ? "Hide metrics"
                                : "Show performance metrics"
                            }
                          >
                            <Activity className="w-3 h-3" />
                            <span className="font-mono">
                              {Math.round(metrics.totalLatency)}ms
                            </span>
                          </button>
                        )}
                        <button
                          onClick={clearConversation}
                          className="p-1.5 rounded-lg bg-dark-800/40 border border-dark-600/30 text-gray-400 hover:text-red-400 hover:border-red-500/30 transition-all duration-200"
                          title="Clear conversation"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setShowSettings(true)}
                          className="p-1.5 rounded-lg bg-dark-800/40 border border-dark-600/30 text-gray-400 hover:text-neon-blue hover:border-neon-blue/30 transition-all duration-200"
                          title="Settings"
                        >
                          <Settings className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </ClientOnly>
                  </div>

                  {/* Error banner */}
                  <ClientOnly fallback={null}>
                    {error && (
                      <div className="mb-3 animate-slide-up flex-shrink-0">
                        <div className="flex items-center space-x-3 px-4 py-2.5 bg-red-500/10 rounded-xl border border-red-500/20 backdrop-blur-sm">
                          <div className="w-6 h-6 rounded-full bg-red-500 flex items-center justify-center flex-shrink-0">
                            <VolumeX className="w-3 h-3 text-white" />
                          </div>
                          <p className="text-sm text-red-300 flex-1">{error}</p>
                          <button
                            onClick={() => setError(null)}
                            className="text-red-400 hover:text-red-300 text-xs font-medium px-2 py-1 rounded-lg hover:bg-red-500/10 transition-colors"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    )}
                  </ClientOnly>

                  {/* Conversation + Metrics row */}
                  <div className="flex gap-3 flex-1 min-h-0 mb-3">
                    {/* Main conversation area — fills available space */}
                    <div className="relative overflow-hidden flex-1 min-h-0 rounded-2xl border border-dark-600/30 bg-dark-900/40 backdrop-blur-sm shadow-xl">
                      <div className="absolute inset-0 bg-gradient-to-b from-neon-blue/[0.03] via-transparent to-neon-purple/[0.03]"></div>

                      <div className="relative z-10 h-full flex flex-col">
                        {/* Messages — fills available space */}
                        <div
                          className="space-y-1 overflow-y-auto scrollbar-thin scrollbar-thumb-neon-blue/20 scrollbar-track-transparent px-4 py-4 flex-1"
                          ref={messagesEndRef}
                        >
                          {messages.map((message, index) => (
                            <EnhancedMessage
                              key={message.id}
                              message={message}
                              onPlayAudio={handlePlayAudio}
                              onDelete={handleDeleteMessage}
                              isPlaying={isSpeaking}
                              className={`animate-fade-in msg-delay-${index % 16}`}
                            />
                          ))}

                          {/* Typing indicator when processing */}
                          {isProcessing && (
                            <div className="flex justify-start">
                              <div className="flex items-start space-x-3 max-w-[85%] lg:max-w-[70%]">
                                <div className="w-10 h-10 rounded-2xl bg-gradient-to-r from-neon-green to-neon-blue flex items-center justify-center shadow-lg flex-shrink-0">
                                  <Brain className="w-5 h-5 text-white" />
                                </div>
                                <div className="ml-3 p-4 rounded-2xl rounded-tl-sm bg-dark-800/60 border border-dark-600/50 backdrop-blur-sm">
                                  <p className="text-xs text-gray-400 mb-1.5">
                                    Thinking...
                                  </p>
                                  <div className="flex space-x-1.5">
                                    <div
                                      className="w-2.5 h-2.5 bg-neon-blue rounded-full animate-bounce"
                                      style={{ animationDelay: "0ms" }}
                                    />
                                    <div
                                      className="w-2.5 h-2.5 bg-neon-purple rounded-full animate-bounce"
                                      style={{ animationDelay: "200ms" }}
                                    />
                                    <div
                                      className="w-2.5 h-2.5 bg-neon-green rounded-full animate-bounce"
                                      style={{ animationDelay: "400ms" }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Speaking indicator with stop button */}
                          {isSpeaking && !isProcessing && (
                            <div className="flex justify-start">
                              <div className="flex items-center space-x-3 px-4 py-2.5 bg-neon-purple/10 rounded-xl border border-neon-purple/20 backdrop-blur-sm">
                                <Volume2 className="w-4 h-4 text-neon-purple animate-pulse" />
                                <span className="text-sm text-neon-purple font-medium">
                                  Speaking response...
                                </span>
                                <button
                                  onClick={handleStopSpeaking}
                                  className="flex items-center space-x-1.5 px-3 py-1.5 bg-red-500/20 hover:bg-red-500/40 border border-red-500/30 rounded-lg text-red-400 hover:text-red-300 transition-all duration-200 text-xs font-medium"
                                  title="Stop speaking"
                                >
                                  <Square className="w-3 h-3 fill-current" />
                                  <span>Stop</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Performance Metrics Panel — collapsible sidebar */}
                    {showMetrics && metrics && (
                      <div className="hidden sm:block w-72 flex-shrink-0 rounded-2xl border border-dark-600/30 bg-dark-900/60 backdrop-blur-sm shadow-xl overflow-y-auto animate-slide-up sm-fixed sm:top-1/4 sm:right-4 sm:z-50">
                        <div className="p-4">
                          <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center space-x-2">
                              <Activity className="w-4 h-4 text-neon-green" />
                              <h3 className="text-sm font-semibold text-white">
                                Performance
                              </h3>
                            </div>
                            <button
                              onClick={() => setShowMetrics(false)}
                              className="p-1 rounded-lg hover:bg-dark-600/50 text-gray-400 hover:text-white transition-colors"
                              title="Close metrics"
                            >
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </div>
                          <PerformanceMetricsComponent
                            metrics={metrics}
                            averageMetrics={averageMetrics}
                          />
                        </div>
                      </div>
                    )}
                    {/* Mobile metrics overlay */}
                    {showMetrics && metrics && (
                      <div className="sm:hidden fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
                        <div className="w-80 rounded-2xl border border-dark-600/30 bg-dark-900/90 backdrop-blur-sm shadow-xl overflow-y-auto max-h-[80vh]">
                          <div className="p-4">
                            <div className="flex items-center justify-between mb-3">
                              <div className="flex items-center space-x-2">
                                <Activity className="w-4 h-4 text-neon-green" />
                                <h3 className="text-sm font-semibold text-white">
                                  Performance
                                </h3>
                              </div>
                              <button
                                onClick={() => setShowMetrics(false)}
                                className="p-1 rounded-lg hover:bg-dark-600/50 text-gray-400 hover:text-white transition-colors"
                                title="Close metrics"
                              >
                                <ChevronRight className="w-4 h-4" />
                              </button>
                            </div>
                            <PerformanceMetricsComponent
                              metrics={metrics}
                              averageMetrics={averageMetrics}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Persistent input bar — text + mic + send */}
                  <div className="flex-shrink-0">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const val = textInput.trim();
                        if (val && !isProcessing) {
                          setTextInput("");
                          handleTranscript(val);
                          // Reset textarea height
                          if (textareaRef.current) {
                            textareaRef.current.style.height = "auto";
                          }
                        }
                      }}
                    >
                      <div className="relative group">
                        <div className="absolute -inset-0.5 bg-gradient-to-r from-neon-blue/30 via-neon-purple/30 to-neon-green/30 rounded-2xl blur opacity-0 group-focus-within:opacity-100 transition-opacity duration-300" />
                        <div className="relative flex items-end bg-dark-800/80 backdrop-blur-xl border border-dark-600/50 rounded-2xl px-4 py-2 focus-within:border-neon-blue/50 transition-all duration-300">
                          <textarea
                            ref={textareaRef}
                            value={textInput}
                            onChange={(e) => {
                              setTextInput(e.target.value);
                              // Auto-resize
                              const ta = e.target;
                              ta.style.height = "auto";
                              ta.style.height =
                                Math.min(ta.scrollHeight, 160) + "px";
                            }}
                            onKeyDown={(e) => {
                              // Enter sends, Shift+Enter adds newline
                              if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                const val = textInput.trim();
                                if (val && !isProcessing) {
                                  setTextInput("");
                                  handleTranscript(val);
                                  // Reset height
                                  if (textareaRef.current) {
                                    textareaRef.current.style.height = "auto";
                                  }
                                }
                              }
                              if (e.key === "Enter" && e.ctrlKey) {
                                e.preventDefault();
                                const val = textInput.trim();
                                if (val && !isProcessing) {
                                  setTextInput("");
                                  handleTranscript(val);
                                  if (textareaRef.current) {
                                    textareaRef.current.style.height = "auto";
                                  }
                                }
                              }
                            }}
                            placeholder="Type a message..."
                            disabled={isProcessing}
                            rows={1}
                            className="flex-1 bg-transparent text-white placeholder-gray-500 focus:outline-none py-2 text-base resize-none max-h-40 scrollbar-thin scrollbar-thumb-neon-blue/20 scrollbar-track-transparent"
                          />
                          <div className="flex items-center space-x-2 ml-2">
                            {/* Stop speaking button in input bar */}
                            {isSpeaking && (
                              <button
                                onClick={handleStopSpeaking}
                                className="p-2.5 bg-red-500/20 hover:bg-red-500/30 border border-red-500/30 rounded-xl text-red-400 hover:text-red-300 transition-all duration-200"
                                title="Stop speaking"
                              >
                                <Square className="w-4 h-4 fill-current" />
                              </button>
                            )}
                            {/* Compact mic button */}
                            <ClientOnly fallback={null}>
                              <SmartVoiceInput
                                compact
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
                            <button
                              type="submit"
                              disabled={isProcessing || !textInput.trim()}
                              className="p-2.5 bg-gradient-to-r from-neon-blue to-neon-purple rounded-xl text-white disabled:opacity-30 hover:scale-105 active:scale-95 transition-all duration-200 shadow-lg disabled:hover:scale-100"
                              title="Send message"
                            >
                              <ArrowRight className="w-5 h-5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </form>
                  </div>
                </div>
              )}
              </ErrorBoundary>
            </main>

            {/* Settings Panel Modal */}
            <ClientOnly fallback={null}>
              <SettingsPanel
                isOpen={showSettings}
                onClose={() => setShowSettings(false)}
                sttModelStatus={sttModelStatus}
                workerStatus={workerStatus}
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
