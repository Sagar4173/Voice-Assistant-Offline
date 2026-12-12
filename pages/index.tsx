import React, { useState, useCallback, useEffect, useRef } from "react";
import Head from "next/head";
import ClientOnly from "@/components/ClientOnly";
import HydrationSafe from "@/components/HydrationSafe";
import EnhancedHeader from "@/components/EnhancedHeader";
import { WelcomeScreen } from "@/components/screens/WelcomeScreen";
import { ConversationView } from "@/components/screens/ConversationView";
import { useWebWorkers } from "@/hooks/useWebWorkers";
import { useLocalLLM } from "@/hooks/useLocalLLM";
import { ttsEngine } from "@/utils/ttsEngine";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import {
  ConversationMessage,
  PerformanceMetrics as IPerformanceMetrics,
} from "@/types";
import { performanceTracker } from "@/utils/performanceTracker";
import {
  sendStreamingMessage,
  toStreamFailure,
} from "@/utils/sendStreamingMessage";
import { queueChatRequest, processOfflineQueue } from "@/utils/offlineQueue";
import {
  canSubmitTranscript,
  decideVoiceTranscriptAction,
  isNonSpeechTranscript,
  stripNonSpeechCaptions,
} from "@/utils/transcriptReview";
import {
  describeNetwork,
  describeOfflineReadiness,
  describeSpeechEngine,
} from "@/utils/sttStatus";
import { webSpeechSTT } from "@/utils/webSpeechSTT";
import AccessibilityEnhancement from "@/components/AccessibilityEnhancement";
import SettingsPanel from "@/components/SettingsPanel";
import OnboardingExperience from "@/components/OnboardingExperience";
import OfflineIndicator from "@/components/OfflineIndicator";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import ErrorBoundary from "@/components/ErrorBoundary";

/**
 * Client ceiling for the non-streaming /api/chat retry. It sits above the
 * route's own upstream deadline (30s) so the server's error envelope normally
 * wins and the user sees why the fallback failed instead of a local abort.
 */
const CHAT_REQUEST_TIMEOUT_MS = 40_000;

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
  // Conversation mode review: a recognised transcript sits in textInput until
  // the user sends or cancels it. Nothing submits while this is true.
  const [isReviewingTranscript, setIsReviewingTranscript] = useState(false);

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

  const { isOnline } = useOfflineStatus();
  const { preferences, updatePreference } = useUserPreferences();

  const {
    status: workerStatus,
    processAudio,
    areWorkersReady,
    error: workerError,
    sttDownloadProgress,
    sttModelStatus,
    sttError: sttEngineError,
    retrySttModel,
    restartWorkers,
  } = useWebWorkers({
    onError: (err) => setError(err.message),
    webSpeechFallbackEnabled:
      preferences.webSpeechFallbackEnabled === true,
    online: isOnline,
  });

  const localLLM = useLocalLLM();
  const llmState = localLLM.state;
  const { ensureLoaded: ensureLocalModel, generateResponse: generateLocalReply } = localLLM;

  // Truthful status labels. The worker status decides which engine handles the
  // next capture, connectivity is reported separately, and "Offline Ready" is
  // only claimed when both local models are actually loaded.
  const speechEngine = describeSpeechEngine({
    sttStatus: workerStatus.stt,
    webSpeechEnabled: preferences.webSpeechFallbackEnabled === true,
    webSpeechSupported: webSpeechSTT.isSupported(),
    online: isOnline,
  });
  const offlineReadiness = describeOfflineReadiness({
    sttStatus: workerStatus.stt,
    llmStatus: llmState.status,
  });
  const network = describeNetwork(isOnline);

  // The local model is loaded on demand — first time the offline fallback is
  // needed, or from Settings → Load Model. It is never loaded at startup and
  // its weights are never downloaded automatically.
  const runLocalFallback = useCallback(
    async (text: string, history: { role: string; content: string }[]) => {
      await ensureLocalModel();
      return generateLocalReply(text, history);
    },
    [ensureLocalModel, generateLocalReply],
  );

  // Stop speaking and reset state
  const handleStopSpeaking = useCallback(() => {
    ttsEngine.stop();
    setIsSpeaking(false);
  }, []);

  /**
   * Stop generating: aborts the in-flight stream. The partial answer stays,
   * the server sees the disconnect and releases its slot, and nothing is
   * retried.
   */
  const handleStopGeneration = useCallback(() => {
    const active = activeStreamRef.current;
    if (!active) return;
    active.controller.abort();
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

  // Update one assistant message by id — the only safe way to apply stream
  // tokens, since "the last assistant message" may belong to another turn.
  const updateMessageById = useCallback((id: string, content: string) => {
    setMessages((prev) => {
      const index = prev.findIndex((m) => m.id === id);
      if (index === -1) return prev;
      const updated = [...prev];
      updated[index] = { ...updated[index], content };
      return updated;
    });
  }, []);

  const removeMessageById = useCallback((id: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
  }, []);

  /** The streaming request currently in flight, if any. */
  const activeStreamRef = useRef<{ id: string; controller: AbortController } | null>(
    null,
  );
  /** Guards against a second submit landing before React commits state. */
  const inFlightRef = useRef(false);
  const [isStreaming, setIsStreaming] = useState(false);
  /** At least one token of the current answer has been rendered. */
  const [hasStreamedText, setHasStreamedText] = useState(false);

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  // Handle speech transcript processing
  const handleTranscript = useCallback(
    async (transcript: string) => {
      // A Whisper caption ("[Music]", "[BLANK_AUDIO]", any case) is not speech.
      // It is dropped before the request, so it can never reach the LLM.
      if (isNonSpeechTranscript(transcript)) {
        console.warn("handleTranscript: non-speech caption ignored");
        return;
      }
      const cleaned = stripNonSpeechCaptions(transcript || "");

      if (!cleaned) {
        console.warn("handleTranscript: Empty transcript received");
        return;
      }
      transcript = cleaned;

      if (inFlightRef.current) {
        // Two triggers in the same tick (voice callback + Enter) would both
        // pass the React state check and bill two Gemini calls.
        console.warn("handleTranscript: a request is already in flight");
        return;
      }
      inFlightRef.current = true;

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
        // performanceTracker.endTimer deletes its start time: a second call
        // records 0 ms and logs a warning, so every exit path shares this.
        const endApiCall = () => {
          if (apiCallLatency === undefined) {
            apiCallLatency = performanceTracker.endTimer("api-call");
          }
          return apiCallLatency;
        };

        const currentMessages = messagesRef.current;
        const conversationHistory = currentMessages.slice(-10).map((msg) => ({
          role: msg.type === "user" ? "user" as const : "assistant" as const,
          content: msg.content,
        }));

        let streamingSucceeded = false;

        if (isOnline) {
          // Try streaming SSE first
          const placeholder = addMessage("assistant", "");
          const controller = new AbortController();
          const active = { id: placeholder.id, controller };
          // Imperative handle for the in-flight request (never rendered).
          // eslint-disable-next-line react-hooks/immutability
          activeStreamRef.current = active;
          setIsStreaming(true);
          setHasStreamedText(false);

          try {
            let streamedText = "";
            let streamError: Error | null = null;

            await sendStreamingMessage(
              transcript,
              conversationHistory,
              {
                onToken: (text) => {
                  // Only ever touch the message this stream owns: a cleared
                  // chat or a stopped stream must not receive late tokens.
                  if (activeStreamRef.current !== active) return;
                  streamedText += text;
                  setHasStreamedText(true);
                  updateMessageById(placeholder.id, streamedText);
                },
                onDone: (fullText) => {
                  streamedText = fullText;
                  if (activeStreamRef.current === active) {
                    updateMessageById(placeholder.id, fullText);
                  }
                },
                onError: (err) => {
                  streamError = err;
                },
              },
              controller.signal,
            );

            if (streamError) throw streamError;

            apiResponse = { message: streamedText };
            endApiCall();
            streamingSucceeded = true;
          } catch (streamErr) {
            // The stream is over: no further token may land, and the stop
            // button no longer applies to it.
            if (activeStreamRef.current === active) activeStreamRef.current = null;
            setIsStreaming(false);

            const failure = toStreamFailure(streamErr);

            if (failure.partialText) {
              // Keep what the model already said. Asking again would bill a
              // second Gemini call for text we already have.
              updateMessageById(placeholder.id, failure.partialText);
              apiResponse = { message: failure.partialText };
              endApiCall();
              streamingSucceeded = true;
              setError(failure.message);
            } else if (!failure.retryable) {
              // Empty-but-complete, truncated, timed out, rate limited,
              // rejected or stopped: surface it instead of spending another
              // request. A user stop says so instead of apologising.
              removeMessageById(placeholder.id);
              endApiCall();
              setError(failure.message);
              addMessage("assistant", failure.message);
              return;
            } else {
            // The request never reached Gemini, so one retry is safe.
            removeMessageById(placeholder.id);

            // Fall back to non-streaming /api/chat
            try {
              const controller = new AbortController();
              const timeoutId = setTimeout(
                () => controller.abort(),
                CHAT_REQUEST_TIMEOUT_MS,
              );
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
                  try {
                    const llmResult = await runLocalFallback(transcript, conversationHistory);
                    apiResponse = { message: llmResult };
                    endApiCall();
                  } catch (llmErr) {
                    console.warn("Local LLM fallback failed:", llmErr);
                  }
                  if (!apiResponse) {
                    queueChatRequest(transcript, conversationHistory);
                    endApiCall();
                    throw new Error(
                      "AI service temporarily unavailable. Request queued for retry.",
                    );
                  }
                } else {
                  endApiCall();
                  throw new Error(errMsg);
                }
              } else {
                apiResponse = await response.json();
                endApiCall();
              }
            } catch (fallbackErr) {
              if (fallbackErr instanceof Error && fallbackErr.message) {
                if (fallbackErr.name === "AbortError") {
                  endApiCall();
                  throw new Error("Request timed out. Please try again.");
                }
                if (
                  apiCallLatency === undefined &&
                  (fallbackErr instanceof TypeError || fallbackErr.name === "TypeError")
                ) {
                  try {
                    apiResponse = await runLocalFallback(transcript, conversationHistory);
                    endApiCall();
                  } catch (llmErr) {
                    console.warn("Local LLM failed, queuing request:", llmErr);
                  }
                  if (!apiResponse) {
                    queueChatRequest(transcript, conversationHistory);
                    endApiCall();
                    throw new Error(
                      "Unable to reach AI service. Request queued for when connection is restored.",
                    );
                  }
                  endApiCall();
                }
                if (!apiResponse) throw fallbackErr;
              }
              endApiCall();
              if (!apiResponse) throw fallbackErr;
            }
            }
          }
        } else {
          // Offline — load the local model on first use, then answer locally
          try {
            apiResponse = await runLocalFallback(transcript, conversationHistory);
            endApiCall();
          } catch (llmErr) {
            console.warn("Local LLM failed, queuing request:", llmErr);
            queueChatRequest(transcript, conversationHistory);
            endApiCall();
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
        // One place frees everything a request owns, so a failed stream, a
        // stop and a normal finish all leave identical state behind.
        activeStreamRef.current = null;
        inFlightRef.current = false;
        setIsStreaming(false);
        setIsProcessing(false);
        setIsSpeaking(false);
        setCurrentTranscript("");
      }
    },
    [addMessage, isOnline, preferences.voiceVolume, removeMessageById, runLocalFallback, updateMessageById],
  );

  /**
   * A transcript from the compact mic in conversation mode. By default it
   * becomes an editable draft in the input area; only an explicit Send submits
   * it. `decideVoiceTranscriptAction` keeps that rule in one place and is the
   * seam for a future optional hands-free mode, which is not implemented.
   */
  const handleVoiceTranscript = useCallback(
    (transcript: string) => {
      const action = decideVoiceTranscriptAction(transcript);
      if (action === "ignore") return;
      const text = transcript.trim();
      if (action === "submit") {
        handleTranscript(text);
        return;
      }
      setCurrentTranscript(text);
      setTextInput(text);
      setIsReviewingTranscript(true);
    },
    [handleTranscript],
  );

  const submitReview = useCallback(() => {
    if (
      !canSubmitTranscript(textInput, {
        reviewing: isReviewingTranscript,
        busy: isProcessing,
      })
    ) {
      return;
    }
    const text = textInput.trim();
    setIsReviewingTranscript(false);
    setCurrentTranscript(text);
    setTextInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    handleTranscript(text);
  }, [handleTranscript, isProcessing, isReviewingTranscript, textInput]);

  const cancelReview = useCallback(() => {
    setIsReviewingTranscript(false);
    setCurrentTranscript("");
    setTextInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  }, []);

  /**
   * One submit path for the input bar: Enter, Ctrl+Enter, the send button and
   * the review strip all end here, so a reviewed transcript cannot be sent
   * twice or bypass the empty-text and in-flight guards.
   */
  const submitComposedText = useCallback(() => {
    if (isReviewingTranscript) {
      submitReview();
      return;
    }
    const val = textInput.trim();
    if (!val || isProcessing) return;
    setTextInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    handleTranscript(val);
  }, [handleTranscript, isProcessing, isReviewingTranscript, submitReview, textInput]);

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
    // Abort first: a stream still running would otherwise keep billing and
    // land tokens on messages that no longer exist.
    activeStreamRef.current?.controller.abort();
    // eslint-disable-next-line react-hooks/immutability -- see the assignment
    activeStreamRef.current = null;
    setMessages([]);
    setCurrentTranscript("");
    setTextInput("");
    setIsReviewingTranscript(false);
    setError(null);
    performanceTracker.clearMetrics();
    setMetrics(null);
    setAverageMetrics(null);
  }, []);

  // Track whether the user is parked at the bottom of the transcript.
  const nearBottomRef = useRef(true);

  // Auto-scroll to bottom when new messages arrive, unless the user has
  // scrolled up to read — streaming must not yank the view every token.
  useEffect(() => {
    if (messagesEndRef.current && nearBottomRef.current) {
      const container = messagesEndRef.current;
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, isProcessing]);

  useEffect(() => {
    const container = messagesEndRef.current;
    if (!container) return;
    const onScroll = () => {
      nearBottomRef.current =
        container.scrollHeight - container.scrollTop - container.clientHeight < 80;
    };
    onScroll();
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => container.removeEventListener("scroll", onScroll);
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

  useKeyboardShortcuts({
    "Space": () => textareaRef.current?.focus(),
    "Escape": () => {
      // A draft under review is the most local thing to discard, then a
      // running request, then speech.
      if (isReviewingTranscript) {
        cancelReview();
        return;
      }
      if (activeStreamRef.current) handleStopGeneration();
      if (isSpeaking) handleStopSpeaking();
      if (error) setError(null);
    },
    "Ctrl+Enter": () => {
      submitComposedText();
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
        <title>Voice Assistant — Private, on-device voice</title>
        <meta
          name="description"
          content="Speak or type. Whisper and a small language model run on this device, so your voice stays with you."
        />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
      </Head>

      <HydrationSafe>
        <AccessibilityEnhancement>
          <div className="flex h-[100dvh] flex-col overflow-hidden">
            <EnhancedHeader
              className="shrink-0"
              onOpenSettings={() => setShowSettings(true)}
            />

            <main
              id="main-content"
              tabIndex={-1}
              className="relative z-10 flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto outline-none"
            >
              <ErrorBoundary>
              {/* Adaptive Layout - Changes based on conversation state */}
              {messages.length === 0 ? (
                <WelcomeScreen
                  value={textInput}
                  onChange={setTextInput}
                  onSubmit={() => {
                    const val = textInput.trim();
                    if (val && !isProcessing) {
                      setTextInput("");
                      handleTranscript(val);
                    }
                  }}
                  engine={speechEngine}
                  network={network}
                  model={llmState}
                  offlineLabel={offlineReadiness.label}
                  offlineDetail={offlineReadiness.detail}
                  workersReady={areWorkersReady()}
                  workerError={workerError}
                  sttDownloadProgress={sttDownloadProgress}
                  onDismissError={() => setError(null)}
                  onRetryModel={retrySttModel}
                  onOpenSettings={() => setShowSettings(true)}
                  isProcessing={isProcessing}
                  isSpeaking={isSpeaking}
                  onVoiceTranscript={(transcript: string) => {
                    setCurrentTranscript(transcript);
                    if (transcript.trim()) {
                      handleTranscript(transcript);
                    }
                  }}
                  onVoiceError={(message: string) => setError(message)}
                  processAudio={processAudio}
                  sttStatus={workerStatus.stt}
                  sttError={sttEngineError}
                />
              ) : (
                <ConversationView
                  status={{
                    messageCount: messages.length,
                    engine: speechEngine,
                    network,
                    model: llmState,
                    latencyMs: metrics ? metrics.totalLatency : null,
                    metricsOpen: showMetrics,
                    onToggleMetrics: () => setShowMetrics(!showMetrics),
                    onClear: clearConversation,
                    onOpenSettings: () => setShowSettings(true),
                  }}
                  list={{
                    messages,
                    scrollRef: messagesEndRef,
                    isProcessing,
                    hasStreamedText,
                    isSpeaking,
                    onPlayAudio: handlePlayAudio,
                    onDelete: handleDeleteMessage,
                    onStopSpeaking: handleStopSpeaking,
                  }}
                  composer={{
                    value: textInput,
                    onChange: setTextInput,
                    textareaRef,
                    onSubmit: submitComposedText,
                    isProcessing,
                    isStreaming,
                    isSpeaking,
                    onStopGeneration: handleStopGeneration,
                    onStopSpeaking: handleStopSpeaking,
                    isReviewingTranscript,
                    reviewSubmitDisabled: !canSubmitTranscript(textInput, {
                      reviewing: isReviewingTranscript,
                      busy: isProcessing,
                    }),
                    onReviewSubmit: submitReview,
                    onReviewCancel: cancelReview,
                    onVoiceTranscript: handleVoiceTranscript,
                    onVoiceError: (message: string) => setError(message),
                    processAudio,
                    sttStatus: workerStatus.stt,
                    sttError: sttEngineError,
                  }}
                  error={error}
                  onDismissError={() => setError(null)}
                  metricsOpen={showMetrics}
                  metrics={metrics}
                  averageMetrics={averageMetrics}
                  onCloseMetrics={() => setShowMetrics(false)}
                />
              )}
              </ErrorBoundary>
            </main>

            {/* Settings Panel Modal */}
            <ClientOnly fallback={null}>
              <SettingsPanel
                isOpen={showSettings}
                onClose={() => setShowSettings(false)}
                sttModelStatus={sttModelStatus}
                sttModel={{
                  status: sttModelStatus.status,
                  progress: sttModelStatus.progress,
                  code: sttModelStatus.code,
                  error: sttModelStatus.error,
                  retry: retrySttModel,
                  // Deleting the cached weights leaves a loaded pipeline behind:
                  // rebuild the worker so the next status reflects the empty cache.
                  onRemoved: restartWorkers,
                }}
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
