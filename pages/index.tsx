import React, { useState, useCallback, useEffect, useRef } from "react";
import Head from "next/head";
import {
  MessageSquare,
  Volume2,
  VolumeX,
  Settings,
  RefreshCw,
  User,
  Bot,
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
  Globe,
} from "lucide-react";
import VoiceRecorder from "@/components/VoiceRecorder";
import RealTimeSpeechRecognition from "@/components/RealTimeSpeechRecognition";
import PerformanceMetrics from "@/components/PerformanceMetrics";
import OfflineIndicator from "@/components/OfflineIndicator";
import ClientOnly from "@/components/ClientOnly";
import SafeTime from "@/components/SafeTime";
import HydrationSafe from "@/components/HydrationSafe";
import { useWebWorkers } from "@/hooks/useWebWorkers";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import {
  ConversationMessage,
  PerformanceMetrics as IPerformanceMetrics,
} from "@/types";
import { performanceTracker } from "@/utils/performanceTracker";
import { playAudio } from "@/utils/audioUtils";
import {
  queueChatRequest,
  processOfflineQueue,
  getQueueStatus,
} from "@/utils/offlineQueue";

export default function Home() {
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [currentTranscript, setCurrentTranscript] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [metrics, setMetrics] = useState<IPerformanceMetrics | null>(null);
  const [averageMetrics, setAverageMetrics] =
    useState<IPerformanceMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [useRealTimeRecognition, setUseRealTimeRecognition] = useState(true);

  // Use a ref for message ID counter to avoid hydration issues
  const messageIdCounter = useRef(0);

  const {
    status: workerStatus,
    processAudio,
    synthesizeSpeech,
    areWorkersReady,
    restartWorkers,
    error: workerError,
  } = useWebWorkers({
    onError: (err) => setError(err.message),
  });

  const { isOnline, queueOperation, processQueue } = useOfflineStatus();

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
    []
  );

  // Handle real-time speech recognition
  const handleRealTimeTranscription = useCallback(
    async (transcript: string) => {
      if (!transcript || !transcript.trim()) {
        console.warn("handleRealTimeTranscription: Empty transcript received");
        return;
      }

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
              throw new Error(`API request failed: ${response.statusText}`);
            }

            apiResponse = await response.json();
            apiCallLatency = performanceTracker.endTimer("api-call");
          } catch (error) {
            // Queue the request for when we're back online using the new offline queue
            queueChatRequest(
              transcript,
              messages.slice(-10).map((msg) => ({
                role: msg.type === "user" ? "user" : "assistant",
                content: msg.content,
              }))
            );

            apiCallLatency = performanceTracker.endTimer("api-call");
            throw new Error(
              "Unable to reach AI service. Request queued for when connection is restored."
            );
          }
        } else {
          // Offline mode - queue the request using the new offline queue
          queueChatRequest(
            transcript,
            messages.slice(-10).map((msg) => ({
              role: msg.type === "user" ? "user" : "assistant",
              content: msg.content,
            }))
          );

          apiCallLatency = performanceTracker.endTimer("api-call");
          throw new Error(
            "Currently offline. Request queued for when connection is restored."
          );
        }

        const responseText = apiResponse.message;
        addMessage("assistant", responseText);

        // Step 2: Text-to-Speech
        setIsSpeaking(true);
        performanceTracker.startTimer("tts-processing");

        try {
          const audioBuffer = await synthesizeSpeech(responseText);
          const ttsLatency = performanceTracker.endTimer("tts-processing");

          // Play the audio
          const audioData = new Float32Array(audioBuffer);
          await playAudio(audioData, 22050);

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
        console.error("handleRealTimeTranscription Error:", error);
        setError(error instanceof Error ? error.message : String(error));

        // Add error message to conversation
        addMessage(
          "assistant",
          "I'm sorry, I encountered an error processing your request. Please try again."
        );
      } finally {
        setIsProcessing(false);
        setIsSpeaking(false);
        setCurrentTranscript("");
      }
    },
    [addMessage, messages, isOnline, synthesizeSpeech]
  );

  // Process audio through the complete pipeline (keep for backward compatibility)
  const processVoiceInput = useCallback(
    async (audioData: Float32Array) => {
      if (!areWorkersReady()) {
        setError("Workers are not ready. Please wait for initialization.");
        return;
      }

      setIsProcessing(true);
      setError(null);

      try {
        performanceTracker.startTimer("total-pipeline");

        // Step 1: Speech-to-Text
        performanceTracker.startTimer("stt-processing");
        const transcript = await processAudio(audioData);
        const sttLatency = performanceTracker.endTimer("stt-processing");

        console.log("processVoiceInput: STT result:", {
          transcript,
          length: transcript.length,
        });

        if (!transcript || !transcript.trim()) {
          console.warn("processVoiceInput: Empty transcript received");

          // Add user feedback for empty transcript
          addMessage(
            "assistant",
            "I didn't hear anything. Please make sure your microphone is working and try speaking again."
          );
          return;
        }

        setCurrentTranscript(transcript);
        addMessage("user", transcript);

        // Step 2: API Call to OpenAI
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
              throw new Error(`API request failed: ${response.statusText}`);
            }

            apiResponse = await response.json();
            apiCallLatency = performanceTracker.endTimer("api-call");
          } catch (error) {
            // Queue the request for when we're back online
            queueOperation("chat", {
              message: transcript,
              conversationHistory: messages.slice(-10).map((msg) => ({
                role: msg.type === "user" ? "user" : "assistant",
                content: msg.content,
              })),
            });

            apiCallLatency = performanceTracker.endTimer("api-call");
            throw new Error(
              "Unable to reach AI service. Request queued for when connection is restored."
            );
          }
        } else {
          // Offline mode - queue the request
          queueOperation("chat", {
            message: transcript,
            conversationHistory: messages.slice(-10).map((msg) => ({
              role: msg.type === "user" ? "user" : "assistant",
              content: msg.content,
            })),
          });

          apiCallLatency = performanceTracker.endTimer("api-call");
          apiResponse = {
            message:
              "I'm currently offline, but I've saved your message. I'll respond when the connection is restored.",
          };
        }

        const assistantMessage = addMessage("assistant", apiResponse.message);

        // Step 3: Text-to-Speech
        performanceTracker.startTimer("tts-synthesis");
        const audioBuffer = await synthesizeSpeech(apiResponse.message);
        const ttsLatency = performanceTracker.endTimer("tts-synthesis");

        const totalLatency = performanceTracker.endTimer("total-pipeline");

        // Record performance metrics
        const currentMetrics: IPerformanceMetrics = {
          sttLatency,
          apiCallLatency,
          ttsLatency,
          totalLatency,
          timestamp: Date.now(),
        };

        performanceTracker.recordMetrics(currentMetrics);
        setMetrics(currentMetrics);

        // Update average metrics
        const avgMetrics = performanceTracker.getAverageMetrics(10);
        if (avgMetrics) {
          setAverageMetrics(avgMetrics);
        }

        // Play the synthesized audio
        setIsSpeaking(true);
        const audioArray = new Float32Array(audioBuffer);
        await playAudio(audioArray, 22050); // Typical TTS sample rate
        setIsSpeaking(false);
      } catch (error) {
        const err = error as Error;
        setError(err.message);
        console.error("Voice processing error:", error);

        // Add error message to conversation
        addMessage(
          "assistant",
          `Sorry, I encountered an error: ${err.message}`
        );
      } finally {
        setIsProcessing(false);
        setCurrentTranscript("");
      }
    },
    [
      areWorkersReady,
      processAudio,
      synthesizeSpeech,
      isOnline,
      messages,
      addMessage,
      queueOperation,
    ]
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
      handleQueuedResponse as EventListener
    );
    window.addEventListener(
      "offline-queue-processed",
      handleQueueProcessed as EventListener
    );
    window.addEventListener("online", handleOnline);

    return () => {
      window.removeEventListener(
        "queued-chat-response",
        handleQueuedResponse as EventListener
      );
      window.removeEventListener(
        "offline-queue-processed",
        handleQueueProcessed as EventListener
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

  return (
    <>
      <Head>
        <title>Voice Assistant - AI Powered Dark</title>
        <meta
          name="description"
          content="Next-generation voice assistant with offline capabilities and real-time AI conversation - Enhanced Dark Theme"
        />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.svg" />
        <link rel="apple-touch-icon" href="/icons/icon-192x192.svg" />
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#00d4ff" />
      </Head>

      <HydrationSafe>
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
          <header className="bg-dark-900/80 backdrop-blur-xl border-b border-neon-blue/20 sticky top-0 z-40">
            <div className="absolute inset-0 bg-gradient-to-r from-neon-blue/5 via-transparent to-neon-purple/5"></div>
            <div className="container-responsive py-3 sm:py-4 relative z-10">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2 sm:space-x-4 min-w-0 flex-1">
                  <div className="relative p-2 sm:p-3 bg-gradient-to-r from-neon-blue to-neon-purple rounded-xl shadow-lg animate-cyber-glow flex-shrink-0">
                    <ClientOnly
                      fallback={<div className="w-5 h-5 sm:w-7 sm:h-7" />}
                    >
                      <MessageSquare className="w-5 h-5 sm:w-7 sm:h-7 text-white" />
                    </ClientOnly>
                    <div className="absolute inset-0 bg-gradient-to-r from-neon-blue to-neon-purple rounded-xl blur opacity-50 -z-10"></div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <h1 className="text-lg sm:text-xl md:text-2xl font-bold text-gradient font-cyber truncate">
                      Voice Assistant
                    </h1>
                    <p className="text-xs sm:text-sm text-gray-400 font-medium hidden xs:block">
                      <span className="text-neon-blue">AI-Powered</span> •
                      <span className="text-neon-green ml-1">
                        Offline Capable
                      </span>{" "}
                      •<span className="text-neon-purple ml-1">Real-Time</span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center space-x-2 sm:space-x-3 flex-shrink-0">
                  <ClientOnly
                    fallback={
                      <div className="w-8 h-5 sm:w-10 sm:h-6 bg-dark-700 rounded-full animate-pulse"></div>
                    }
                  >
                    <OfflineIndicator />
                  </ClientOnly>
                  <button
                    onClick={restartWorkers}
                    className="p-1.5 sm:p-2 text-gray-400 hover:text-neon-blue hover:bg-dark-800/50 rounded-lg transition-all duration-200 hover:shadow-neon touch-manipulation"
                    title="Restart AI Workers"
                  >
                    <ClientOnly
                      fallback={<div className="w-4 h-4 sm:w-5 sm:h-5" />}
                    >
                      <RefreshCw className="w-4 h-4 sm:w-5 sm:h-5" />
                    </ClientOnly>
                  </button>
                  <button
                    onClick={clearConversation}
                    className="btn-secondary text-xs sm:text-sm px-2 py-1.5 sm:px-4 sm:py-2 hidden xs:block"
                  >
                    Clear Chat
                  </button>
                  {/* Mobile menu button for smaller screens */}
                  <button
                    onClick={clearConversation}
                    className="btn-secondary p-1.5 xs:hidden"
                    title="Clear Chat"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </header>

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
                Experience the future of human-AI interaction with our advanced
                voice assistant.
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
                  <div className="absolute inset-0 bg-gradient-to-r from-neon-yellow/10 to-neon-orange/10 rounded-2xl blur"></div>
                  <div className="relative p-6 bg-dark-800/60 backdrop-blur-xl border border-neon-yellow/30 rounded-2xl shadow-lg animate-slide-up">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-3">
                        <div className="relative w-8 h-8 bg-gradient-to-r from-neon-yellow to-neon-orange rounded-full flex items-center justify-center">
                          <div className="w-4 h-4 bg-white rounded-full animate-pulse" />
                          <div className="absolute inset-0 bg-gradient-to-r from-neon-yellow to-neon-orange rounded-full animate-ping opacity-75"></div>
                        </div>
                        <div>
                          <h3 className="font-semibold text-neon-yellow">
                            <ClientOnly fallback="Initializing AI Engine...">
                              {workerError
                                ? "AI Engine Issue"
                                : "Initializing AI Engine..."}
                            </ClientOnly>
                          </h3>
                          <p className="text-sm text-gray-300">
                            <ClientOnly fallback="Loading speech processing capabilities...">
                              {workerError
                                ? workerError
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

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 lg:gap-8">
              {/* Enhanced Main Chat Area */}
              <div className="xl:col-span-2 space-y-6 sm:space-y-8">
                {/* Voice Input Method Toggle with Enhanced Design */}
                <ClientOnly fallback={null}>
                  <div className="card-gradient relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-br from-neon-blue/10 to-neon-purple/10 rounded-full -translate-y-16 translate-x-16"></div>

                    <div className="relative z-10">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 sm:mb-6 gap-4">
                        <div>
                          <h3 className="text-lg sm:text-xl font-semibold text-white mb-2">
                            Voice Input Method
                          </h3>
                          <p className="text-xs sm:text-sm text-gray-400">
                            Choose your preferred voice interaction mode
                          </p>
                        </div>
                        <button
                          onClick={() =>
                            setUseRealTimeRecognition(!useRealTimeRecognition)
                          }
                          className="group relative px-4 py-2 sm:px-6 sm:py-3 bg-gradient-to-r from-neon-blue to-neon-purple text-white rounded-xl font-medium transition-all duration-300 hover:scale-105 border border-neon-blue/30 overflow-hidden text-sm sm:text-base touch-manipulation flex-shrink-0"
                        >
                          <div className="absolute inset-0 bg-gradient-to-r from-neon-purple to-neon-blue opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
                          <span className="relative flex items-center space-x-2">
                            <span className="whitespace-nowrap">
                              Switch to{" "}
                              {useRealTimeRecognition
                                ? "Recording"
                                : "Real-time"}
                            </span>
                            <div className="w-4 h-4 sm:w-5 sm:h-5 bg-white/20 rounded-full flex items-center justify-center">
                              <div className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-white rounded-full transition-transform duration-300 group-hover:scale-110" />
                            </div>
                          </span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                        <div
                          className={`p-3 sm:p-4 rounded-xl border-2 transition-all duration-300 ${
                            useRealTimeRecognition
                              ? "border-neon-blue/50 bg-neon-blue/10 shadow-neon backdrop-blur-sm"
                              : "border-dark-600/50 bg-dark-800/30 hover:border-dark-500/50 backdrop-blur-sm"
                          }`}
                        >
                          <div className="flex items-center space-x-2 sm:space-x-3 mb-2">
                            <div
                              className={`w-6 h-6 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center transition-all duration-300 text-sm ${
                                useRealTimeRecognition
                                  ? "bg-neon-blue text-white shadow-neon"
                                  : "bg-dark-600 text-gray-400"
                              }`}
                            >
                              🎤
                            </div>
                            <h4 className="font-semibold text-white text-sm sm:text-base">
                              Real-time Mode
                            </h4>
                          </div>
                          <p className="text-xs sm:text-sm text-gray-400">
                            Instant speech recognition as you speak. Recommended
                            for natural conversations.
                          </p>
                        </div>

                        <div
                          className={`p-3 sm:p-4 rounded-xl border-2 transition-all duration-300 ${
                            !useRealTimeRecognition
                              ? "border-neon-purple/50 bg-neon-purple/10 shadow-neon-purple backdrop-blur-sm"
                              : "border-dark-600/50 bg-dark-800/30 hover:border-dark-500/50 backdrop-blur-sm"
                          }`}
                        >
                          <div className="flex items-center space-x-2 sm:space-x-3 mb-2">
                            <div
                              className={`w-6 h-6 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center transition-all duration-300 text-sm ${
                                !useRealTimeRecognition
                                  ? "bg-neon-purple text-white shadow-neon-purple"
                                  : "bg-dark-600 text-gray-400"
                              }`}
                            >
                              📹
                            </div>
                            <h4 className="font-semibold text-white text-sm sm:text-base">
                              Recording Mode
                            </h4>
                          </div>
                          <p className="text-xs sm:text-sm text-gray-400">
                            Record first, then process. Better for longer
                            messages or poor connection.
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </ClientOnly>

                {/* Enhanced Voice Input Component */}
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
                  {useRealTimeRecognition ? (
                    <div className="card-gradient hover-lift relative overflow-hidden">
                      {/* Background decoration */}
                      <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-br from-neon-green/20 to-neon-blue/20 rounded-full -translate-y-16 translate-x-16 blur-xl"></div>
                      <div className="absolute inset-0 bg-gradient-to-r from-neon-green/5 via-transparent to-neon-blue/5"></div>

                      <div className="relative z-10">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 sm:mb-6 gap-3">
                          <div className="flex items-center space-x-3 min-w-0 flex-1">
                            <div className="relative w-10 h-10 sm:w-12 sm:h-12 bg-gradient-to-r from-neon-green to-neon-blue rounded-xl flex items-center justify-center shadow-lg animate-neon-pulse flex-shrink-0">
                              <Mic className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                              <div className="absolute inset-0 bg-gradient-to-r from-neon-green to-neon-blue rounded-xl blur opacity-50 animate-pulse"></div>
                            </div>
                            <div className="min-w-0 flex-1">
                              <h3 className="text-lg sm:text-xl font-semibold text-white truncate">
                                Real-time Speech Recognition
                              </h3>
                              <p className="text-xs sm:text-sm text-gray-400">
                                Click to start listening and speak naturally
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center space-x-2 px-3 py-1 bg-neon-green/20 backdrop-blur-sm rounded-full border border-neon-green/30 flex-shrink-0">
                            <div className="w-2 h-2 bg-neon-green rounded-full animate-pulse shadow-neon-green"></div>
                            <span className="text-xs font-medium text-neon-green">
                              LIVE
                            </span>
                          </div>
                        </div>
                        <RealTimeSpeechRecognition
                          onTranscription={handleRealTimeTranscription}
                          onError={(err) => setError(err.message)}
                          isProcessing={isProcessing}
                          disabled={false}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="card-gradient hover-lift relative overflow-hidden">
                      {/* Background decoration */}
                      <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-br from-neon-purple/20 to-neon-pink/20 rounded-full -translate-y-16 translate-x-16 blur-xl"></div>
                      <div className="absolute inset-0 bg-gradient-to-r from-neon-purple/5 via-transparent to-neon-pink/5"></div>

                      <div className="relative z-10">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 sm:mb-6 gap-3">
                          <div className="flex items-center space-x-3 min-w-0 flex-1">
                            <div className="relative w-10 h-10 sm:w-12 sm:h-12 bg-gradient-to-r from-neon-purple to-neon-pink rounded-xl flex items-center justify-center shadow-lg animate-neon-pulse flex-shrink-0">
                              <Volume2 className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                              <div className="absolute inset-0 bg-gradient-to-r from-neon-purple to-neon-pink rounded-xl blur opacity-50 animate-pulse"></div>
                            </div>
                            <div className="min-w-0 flex-1">
                              <h3 className="text-lg sm:text-xl font-semibold text-white truncate">
                                Audio Recording
                              </h3>
                              <p className="text-xs sm:text-sm text-gray-400">
                                Record your message and process offline
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center space-x-2 px-3 py-1 bg-neon-purple/20 backdrop-blur-sm rounded-full border border-neon-purple/30 flex-shrink-0">
                            <div className="w-2 h-2 bg-neon-purple rounded-full animate-pulse shadow-neon-purple"></div>
                            <span className="text-xs font-medium text-neon-purple">
                              RECORD
                            </span>
                          </div>
                        </div>
                        <VoiceRecorder
                          onAudioData={processVoiceInput}
                          onError={(err) => setError(err.message)}
                          isProcessing={isProcessing}
                          disabled={!areWorkersReady()}
                          maxDuration={300000} // 5 minutes
                        />
                      </div>
                    </div>
                  )}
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

                        <div className="space-y-4">
                          {isProcessing && (
                            <div className="flex items-center space-x-4 p-4 bg-neon-blue/10 backdrop-blur-sm rounded-xl border border-neon-blue/30">
                              <div className="relative">
                                <div className="animate-spin rounded-full h-8 w-8 border-3 border-neon-blue border-t-transparent" />
                                <div className="absolute inset-0 flex items-center justify-center">
                                  <div className="w-2 h-2 bg-neon-blue rounded-full animate-pulse shadow-neon" />
                                </div>
                              </div>
                              <div>
                                <p className="font-medium text-neon-blue">
                                  Processing your voice...
                                </p>
                                <p className="text-sm text-gray-400">
                                  Converting speech to text and generating AI
                                  response
                                </p>
                              </div>
                            </div>
                          )}

                          {isSpeaking && (
                            <div className="flex items-center space-x-4 p-4 bg-neon-green/10 backdrop-blur-sm rounded-xl border border-neon-green/30">
                              <div className="relative">
                                <ClientOnly
                                  fallback={
                                    <div className="w-8 h-8 bg-neon-green rounded-full animate-pulse shadow-neon-green" />
                                  }
                                >
                                  <Volume2 className="w-8 h-8 text-neon-green animate-bounce-slow shadow-neon-green" />
                                </ClientOnly>
                              </div>
                              <div>
                                <p className="font-medium text-neon-green">
                                  Speaking response...
                                </p>
                                <p className="text-sm text-gray-400">
                                  Playing AI-generated voice response
                                </p>
                              </div>
                            </div>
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
                            fallback={<div className="w-4 h-4 sm:w-6 sm:h-6" />}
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
                        <div className="text-xs sm:text-sm text-gray-400 bg-dark-800/40 backdrop-blur-sm px-3 py-1 rounded-full border border-dark-600/30 flex-shrink-0">
                          {messages.length} message
                          {messages.length !== 1 ? "s" : ""}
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
                            Your AI assistant is ready to chat. Use the voice
                            input above to start an intelligent conversation.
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
                      <div className="space-y-4 sm:space-y-6 max-h-96 overflow-y-auto scrollbar-thin scrollbar-thumb-neon-blue/30 scrollbar-track-dark-800 pr-2">
                        {messages.map((message, index) => (
                          <div
                            key={message.id}
                            className={`flex animate-fade-in msg-delay-${
                              index % 16
                            } ${
                              message.type === "user"
                                ? "justify-end"
                                : "justify-start"
                            }`}
                          >
                            <div
                              className={`relative max-w-[85%] sm:max-w-sm md:max-w-md px-3 py-2 sm:px-4 sm:py-3 rounded-xl shadow-lg transition-all duration-300 hover:scale-105 ${
                                message.type === "user"
                                  ? "message-bubble-user"
                                  : "message-bubble-assistant"
                              }`}
                            >
                              <div className="flex items-start space-x-2 sm:space-x-3">
                                <div
                                  className={`w-6 h-6 sm:w-8 sm:h-8 rounded-full flex items-center justify-center flex-shrink-0 shadow-lg ${
                                    message.type === "user"
                                      ? "bg-gradient-to-r from-neon-blue to-neon-purple"
                                      : "bg-gradient-to-r from-neon-green to-neon-blue"
                                  }`}
                                >
                                  <ClientOnly
                                    fallback={
                                      <div className="w-3 h-3 sm:w-4 sm:h-4" />
                                    }
                                  >
                                    {message.type === "user" ? (
                                      <User className="w-3 h-3 sm:w-4 sm:h-4 text-white" />
                                    ) : (
                                      <Bot className="w-3 h-3 sm:w-4 sm:h-4 text-white" />
                                    )}
                                  </ClientOnly>
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-xs sm:text-sm font-medium mb-1">
                                    {message.type === "user"
                                      ? "You"
                                      : "Assistant"}
                                  </p>
                                  <div className="text-xs sm:text-sm leading-relaxed">
                                    {message.content}
                                  </div>
                                  <div className="mt-1 sm:mt-2 text-xs text-gray-500">
                                    <ClientOnly
                                      fallback={<span>Just now</span>}
                                    >
                                      <SafeTime timestamp={message.timestamp} />
                                    </ClientOnly>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Enhanced Sidebar */}
              <div className="space-y-6 sm:space-y-8">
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
                            fallback={<div className="w-4 h-4 sm:w-6 sm:h-6" />}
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
                                isOnline ? "text-neon-green" : "text-red-400"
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
                                isOnline ? "text-neon-green" : "text-red-400"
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
                          ].map(({ step, title, description, icon, color }) => (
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
                          ))}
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
          </main>

          {/* Floating Quick Action Button */}
          <ClientOnly fallback={null}>
            <div className="fixed bottom-8 right-8 z-50">
              <button
                onClick={() =>
                  setUseRealTimeRecognition(!useRealTimeRecognition)
                }
                className="group relative w-16 h-16 bg-gradient-to-r from-neon-blue to-neon-purple text-white rounded-full shadow-2xl hover:shadow-3xl transition-all duration-300 hover:scale-110 focus:ring-4 focus:ring-neon-blue/50 border border-neon-blue/30 overflow-hidden"
                title={`Switch to ${
                  useRealTimeRecognition ? "Recording" : "Real-time"
                } mode`}
              >
                {/* Pulse ring effect */}
                <div className="absolute inset-0 rounded-full bg-neon-blue/40 opacity-20 animate-ping"></div>
                <div className="absolute inset-0 rounded-full bg-gradient-to-r from-neon-blue to-neon-purple opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>

                {/* Main icon */}
                <div className="relative z-10 flex items-center justify-center w-full h-full">
                  {useRealTimeRecognition ? (
                    <Mic className="w-7 h-7 transition-transform group-hover:scale-110" />
                  ) : (
                    <Volume2 className="w-7 h-7 transition-transform group-hover:scale-110" />
                  )}
                </div>

                {/* Mode indicator badge */}
                <div className="absolute -top-2 -right-2 w-6 h-6 bg-gradient-to-r from-neon-yellow to-neon-orange rounded-full flex items-center justify-center shadow-lg">
                  <span className="text-xs font-bold text-white">
                    {useRealTimeRecognition ? "RT" : "RC"}
                  </span>
                </div>
              </button>
            </div>
          </ClientOnly>
        </div>
      </HydrationSafe>
    </>
  );
}
