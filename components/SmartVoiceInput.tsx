// Smart Unified Voice Input - Automatically chooses best method
import React, { useState, useCallback, useRef, useEffect } from "react";
import {
  Mic,
  Square,
  Loader,
  WifiOff,
  AlertTriangle,
  Send,
} from "lucide-react";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import { audioFeedback } from "@/utils/audioFeedback";
import { useVoiceRecording } from "@/hooks/useVoiceRecording";
import ClientOnly from "./ClientOnly";

interface SmartVoiceInputProps {
  onTranscription?: (text: string) => void;
  onError?: (error: Error) => void;
  isProcessing?: boolean;
  disabled?: boolean;
  className?: string;
  /** Worker-based STT processor from useWebWorkers (handles offline Whisper WASM) */
  sttProcessAudio?: (
    audioData: Float32Array,
    sampleRate?: number,
  ) => Promise<string>;
  /** Current STT worker status */
  sttStatus?: string;
  /** Compact mode — small inline button, no status text or rings */
  compact?: boolean;
}

export default function SmartVoiceInput({
  onTranscription,
  onError,
  isProcessing = false,
  disabled = false,
  className = "",
  sttProcessAudio,
  sttStatus,
  compact = false,
}: SmartVoiceInputProps) {
  const [isActive, setIsActive] = useState(false);
  const [currentTranscript, setCurrentTranscript] = useState("");
  const [inputMethod, setInputMethod] = useState<
    "realtime" | "recording" | null
  >(null);
  const [isProcessingRecording, setIsProcessingRecording] = useState(false);
  const [sttError, setSttError] = useState<string | null>(null);
  const [showTextInput, setShowTextInput] = useState(false);
  const [textInputValue, setTextInputValue] = useState("");
  const { preferences } = useUserPreferences();
  const { isOnline } = useOfflineStatus();

  // Detect browser capabilities synchronously on first render (avoids flash of "not available")
  const [capabilities, setCapabilities] = useState(() => {
    if (typeof window === "undefined") {
      return { hasWebSpeech: false, hasMediaRecorder: false, isOnline: true };
    }
    return {
      hasWebSpeech: !!(
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition
      ),
      hasMediaRecorder: !!(
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === "function" &&
        typeof MediaRecorder !== "undefined"
      ),
      isOnline: navigator.onLine,
    };
  });

  const recognitionRef = useRef<any>(null);
  const onTranscriptionRef = useRef(onTranscription);
  const fallbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const minDurationTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordingStartTimeRef = useRef<number>(0);
  const realtimeFailedRef = useRef(false);
  const MIN_RECORDING_DURATION_MS = 1500;

  const callbacksRef = useRef({
    onRecordingComplete: async (_audioData: Float32Array, _sampleRate: number) => {},
    onError: (_error: Error) => {},
  });

  const {
    recordingState,
    startRecording: startFallbackRecording,
    stopRecording: stopFallbackRecording,
  } = useVoiceRecording({
    onRecordingComplete: (audioData, sampleRate) =>
      callbacksRef.current.onRecordingComplete(audioData, sampleRate),
    onError: (error) => callbacksRef.current.onError(error),
    vadThreshold: preferences.vadThreshold,
  });

  // Keep capabilities in sync when online status changes
  useEffect(() => {
    setCapabilities((prev) => ({ ...prev, isOnline }));
  }, [isOnline]);

  // Keep onTranscriptionRef in sync for stale-closure-safe recognition handlers
  useEffect(() => {
    onTranscriptionRef.current = onTranscription;
  }, [onTranscription]);

  // Smart method selection
  const selectBestMethod = useCallback((): "realtime" | "recording" => {
    // If realtime previously failed with network error, go straight to recording
    if (realtimeFailedRef.current) {
      return "recording";
    }

    // 1. If offline or no internet, use recording mode
    if (!isOnline) {
      return "recording";
    }

    // 2. If Web Speech API available and online, prefer real-time
    if (capabilities.hasWebSpeech && isOnline) {
      return "realtime";
    }

    // 3. Fallback to recording if MediaRecorder available
    if (capabilities.hasMediaRecorder) {
      return "recording";
    }

    // 4. Default to real-time (will show error if not supported)
    return "realtime";
  }, [capabilities, isOnline]);

  // Handle fallback to recording mode
  const handleFallbackToRecording = useCallback(async () => {
    setInputMethod("recording");
    setIsActive(true); // Keep button active — user needs to click stop
    recordingStartTimeRef.current = Date.now();
    if (preferences.audioFeedbackEnabled) {
      await audioFeedback.playNotification();
    }
    startFallbackRecording();
  }, [preferences.audioFeedbackEnabled, startFallbackRecording]);

  // Initialize real-time recognition
  const initializeRealTimeRecognition = useCallback(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) return null;

    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = preferences.preferredLanguage || "en-US";
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setIsActive(true);
      setCurrentTranscript("");
    };

    recognition.onresult = (event: any) => {
      let finalTranscript = "";
      let interimTranscript = "";

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTranscript += transcript;
        } else {
          interimTranscript += transcript;
        }
      }

      const fullTranscript = finalTranscript || interimTranscript;
      setCurrentTranscript(fullTranscript);

      if (finalTranscript) {
        onTranscriptionRef.current?.(finalTranscript);
        setIsActive(false);
      }
    };

    recognition.onerror = (event: any) => {
      console.warn("Real-time recognition failed:", event.error);

      // Smart fallback to recording mode
      if (event.error === "network" || event.error === "service-not-allowed") {
        console.log("Falling back to recording mode...");
        realtimeFailedRef.current = true; // Don't try realtime again this session
        // Don't set isActive=false here — handleFallbackToRecording will keep it active
        handleFallbackToRecording();
      } else {
        setIsActive(false);
        onError?.(new Error(`Voice recognition failed: ${event.error}`));
      }
    };

    recognition.onend = () => {
      // Only deactivate if we didn't fall back to recording
      if (inputMethod !== "recording" && !recordingState.isRecording) {
        setIsActive(false);
      }
    };

    return recognition;
  }, [
    preferences.preferredLanguage,
    onError,
    handleFallbackToRecording,
    inputMethod,
    recordingState.isRecording,
  ]);

  // Keep callbacks ref in sync
  useEffect(() => {
    async function processAudioWithSTT(
      audioData: Float32Array,
      sampleRate: number = 16000,
    ): Promise<string> {
      console.log("processAudioWithSTT: starting", {
        hasSttProcessAudio: !!sttProcessAudio,
        sttStatus,
        audioLength: audioData.length,
        sampleRate,
      });

      if (sttProcessAudio && sttStatus === "ready") {
        try {
          // Normalize audio if too quiet — Whisper may return empty for
          // low-amplitude input from certain microphone configurations.
          let maxSample = 0;
          for (let i = 0; i < audioData.length; i++) {
            const abs = Math.abs(audioData[i]);
            if (abs > maxSample) maxSample = abs;
          }
          let normalizedAudio = audioData;
          if (maxSample > 0 && maxSample < 0.15) {
            const gain = 0.3 / maxSample;
            normalizedAudio = new Float32Array(audioData.length);
            for (let i = 0; i < audioData.length; i++) {
              normalizedAudio[i] = audioData[i] * gain;
            }
            console.log("processAudioWithSTT: boosted audio gain", {
              maxSample: maxSample.toFixed(6),
              gain: gain.toFixed(2),
            });
          } else {
            console.log("processAudioWithSTT: audio level OK", {
              maxSample: maxSample.toFixed(6),
            });
          }

          console.log("processAudioWithSTT: sending to Whisper worker...");
          const text = await sttProcessAudio(normalizedAudio, sampleRate);
          console.log(
            "processAudioWithSTT: Whisper result:",
            JSON.stringify(text),
          );
          if (text && text.trim()) {
            return text;
          }
          console.warn("processAudioWithSTT: Whisper returned empty result");
        } catch (error) {
          console.warn("processAudioWithSTT: Whisper failed:", error);
        }
      }

      const errorMsg = !capabilities.isOnline
        ? "Offline speech recognition requires the Whisper AI model. Connect to the internet and reload to download it."
        : "Speech-to-text is unavailable right now. You can type your message below instead.";

      console.warn(
        "processAudioWithSTT: no STT available, showing text input fallback",
      );
      setSttError(errorMsg);
      return "";
    }

    async function handleFallbackComplete(
      audioData: Float32Array,
      sampleRate: number,
    ) {
      console.log("handleFallbackComplete: received audio data", {
        length: audioData.length,
        sampleRate,
        hasData: audioData.length > 0,
        sttStatus,
      });
      setIsProcessingRecording(true);
      setSttError(null);
      try {
        let transcript = await processAudioWithSTT(audioData, sampleRate);
        console.log(
          "handleFallbackComplete: STT result:",
          JSON.stringify(transcript),
        );

        if (transcript) {
          transcript = transcript
            .replace(/\[[A-Z_]+\]/g, "")
            .replace(/^[\s.,!?;:]+$/, "")
            .trim();
        }

        if (transcript && transcript.trim()) {
          onTranscription?.(transcript);
          setIsActive(false);
          setInputMethod(null);
          setIsProcessingRecording(false);
        } else {
          console.log(
            "handleFallbackComplete: No transcript, showing text input fallback",
          );
          setIsProcessingRecording(false);
          setShowTextInput(true);
        }
      } catch (error) {
        console.error("handleFallbackComplete: error:", error);
        setSttError((error as Error).message);
        setIsProcessingRecording(false);
        setShowTextInput(true);
      }
    }

    function handleFallbackError(error: Error) {
      console.error("handleFallbackError:", error);
      setSttError(error.message);
      setIsActive(false);
      setInputMethod(null);
      setIsProcessingRecording(false);
    }

    callbacksRef.current = { onRecordingComplete: handleFallbackComplete, onError: handleFallbackError };
  }, [sttStatus, sttProcessAudio, capabilities.isOnline, onTranscription]);

  // Submit typed text from fallback text input
  const handleTextSubmit = useCallback(() => {
    const text = textInputValue.trim();
    if (text) {
      onTranscription?.(text);
    }
    setTextInputValue("");
    setShowTextInput(false);
    setSttError(null);
    setIsActive(false);
    setInputMethod(null);
  }, [textInputValue, onTranscription]);

  // Dismiss the text input fallback
  const handleDismissTextInput = useCallback(() => {
    setTextInputValue("");
    setShowTextInput(false);
    setSttError(null);
    setIsActive(false);
    setInputMethod(null);
  }, []);

  // Main activation handler
  const handleActivate = useCallback(async () => {
    if (isActive || disabled || isProcessing || recordingState.isRecording)
      return;

    // Smart method selection
    const selectedMethod = selectBestMethod();
    setInputMethod(selectedMethod);

    if (preferences.audioFeedbackEnabled) {
      await audioFeedback.playRecordingStart();
    }

    try {
      if (selectedMethod === "realtime") {
        // Try real-time first
        const recognition = initializeRealTimeRecognition();
        if (recognition) {
          recognitionRef.current = recognition;
          recognition.start();

          // Set a timeout to fallback to recording if no results
          fallbackTimeoutRef.current = setTimeout(() => {
            if (isActive && !currentTranscript) {
              console.log(
                "No transcription after 5s, falling back to recording...",
              );
              recognition.stop();
              handleFallbackToRecording();
            }
          }, 5000);
        } else {
          // Immediate fallback if no recognition available
          handleFallbackToRecording();
        }
      } else {
        // Start with recording mode
        setIsActive(true);
        recordingStartTimeRef.current = Date.now();
        startFallbackRecording();
      }
    } catch (error) {
      onError?.(error as Error);
      setIsActive(false);
    }
  }, [
    isActive,
    disabled,
    isProcessing,
    selectBestMethod,
    preferences.audioFeedbackEnabled,
    initializeRealTimeRecognition,
    handleFallbackToRecording,
    startFallbackRecording,
    currentTranscript,
    onError,
    recordingState.isRecording,
  ]);

  // Stop handler
  const handleStopRef = useRef<() => void>(() => {});
  const handleStop = useCallback(async () => {
    if (!isActive && !recordingState.isRecording) return;

    // Enforce minimum recording duration to avoid 60ms stub recordings
    if (recordingState.isRecording && recordingStartTimeRef.current > 0) {
      const elapsed = Date.now() - recordingStartTimeRef.current;
      if (elapsed < MIN_RECORDING_DURATION_MS) {
        const remaining = MIN_RECORDING_DURATION_MS - elapsed;
        console.log(
          `Recording too short (${elapsed}ms), waiting ${remaining}ms more...`,
        );
        if (minDurationTimeoutRef.current) clearTimeout(minDurationTimeoutRef.current);
        minDurationTimeoutRef.current = setTimeout(() => {
          minDurationTimeoutRef.current = null;
          handleStopRef.current();
        }, remaining);
        return;
      }
    }

    if (preferences.audioFeedbackEnabled) {
      await audioFeedback.playRecordingStop();
    }

    // Clear fallback timeout
    if (fallbackTimeoutRef.current) {
      clearTimeout(fallbackTimeoutRef.current);
      fallbackTimeoutRef.current = null;
    }

    // Stop appropriate service
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
    }

    if (recordingState.isRecording) {
      stopFallbackRecording();
      // Don't reset isActive/inputMethod here — handleFallbackComplete will
      // do it after processing finishes, so the user sees a "processing" state.
      return;
    }

    setIsActive(false);
    setInputMethod(null);
  }, [
    isActive,
    preferences.audioFeedbackEnabled,
    recordingState.isRecording,
    stopFallbackRecording,
  ]);
  useEffect(() => { handleStopRef.current = handleStop; }, [handleStop]);

  // Cleanup timeouts and recognition on unmount
  useEffect(() => {
    return () => {
      if (fallbackTimeoutRef.current) clearTimeout(fallbackTimeoutRef.current);
      if (minDurationTimeoutRef.current) clearTimeout(minDurationTimeoutRef.current);
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch {}
        recognitionRef.current = null;
      }
    };
  }, []);

  // Get status message
  const getStatusMessage = () => {
    if (isProcessingRecording) {
      return "Processing audio...";
    }
    if (showTextInput) {
      return "";
    }
    if (recordingState.isRecording) {
      return "Recording... click to stop";
    }
    if (!isActive) {
      return "Click to start speaking";
    }

    switch (inputMethod) {
      case "realtime":
        return "Listening... speak now";
      case "recording":
        return "Recording... click to stop";
      default:
        return "Initializing...";
    }
  };

  // Get status color
  const getStatusColor = () => {
    if (isProcessingRecording) return "text-blue-600 animate-pulse";
    if (recordingState.isRecording) return "text-red-600";
    if (!isActive) return "text-gray-500";

    switch (inputMethod) {
      case "realtime":
        return "text-green-600";
      case "recording":
        return "text-red-600";
      default:
        return "text-blue-600";
    }
  };

  const canUseVoice =
    capabilities.hasWebSpeech || capabilities.hasMediaRecorder;

  // Derived active state: true if isActive OR recording is running OR processing
  const showActive =
    isActive || recordingState.isRecording || isProcessingRecording;

  // When showTextInput or processing, hide the main button
  const showButton = !showTextInput;

  if (!canUseVoice) {
    if (compact) return null;
    return (
      <div className={`text-center py-8 ${className}`}>
        <div className="w-16 h-16 mx-auto bg-gray-200 rounded-full flex items-center justify-center mb-4">
          <Mic className="w-8 h-8 text-gray-400" />
        </div>
        <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">
          Voice Input Not Available
        </h3>
        <p className="text-gray-600 dark:text-gray-400">
          Your browser doesn't support voice input. Please use a modern browser
          like Chrome, Edge, or Safari.
        </p>
      </div>
    );
  }

  // ─── Compact mode: small inline mic button ───
  if (compact) {
    return (
      <button
        onClick={showActive ? handleStop : handleActivate}
        disabled={disabled || isProcessing}
        className={`relative p-2.5 rounded-xl transition-all duration-200 focus:outline-none disabled:opacity-40 disabled:cursor-not-allowed ${
          showActive
            ? "bg-red-500 hover:bg-red-600 text-white shadow-lg shadow-red-500/30"
            : "bg-dark-700/60 hover:bg-dark-600/60 text-gray-400 hover:text-neon-blue border border-dark-600/30 hover:border-neon-blue/30"
        } ${className}`}
        title={showActive ? "Stop Recording" : "Voice Input"}
      >
        <ClientOnly fallback={<div className="w-5 h-5" />}>
          {isProcessing || isProcessingRecording ? (
            <Loader className="w-5 h-5 animate-spin" />
          ) : showActive ? (
            <Square className="w-5 h-5" />
          ) : (
            <Mic className="w-5 h-5" />
          )}
        </ClientOnly>
        {showActive && (
          <div className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-red-400 rounded-full animate-ping" />
        )}
      </button>
    );
  }

  return (
    <div className={`flex flex-col items-center space-y-6 ${className}`}>
      {/* Text Input Fallback — shown when STT is unavailable after recording */}
      {showTextInput && (
        <div className="w-full max-w-md mx-auto space-y-3 animate-slide-up">
          {sttError && (
            <div className="flex items-start gap-2 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
              <AlertTriangle className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
              <p className="text-sm text-amber-300">{sttError}</p>
            </div>
          )}
          <div className="flex gap-2">
            <input
              type="text"
              value={textInputValue}
              onChange={(e) => setTextInputValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleTextSubmit();
              }}
              placeholder="Type what you said..."
              className="flex-1 px-4 py-3 bg-dark-800 border border-dark-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-neon-blue/50 focus:border-neon-blue/50"
              autoFocus
            />
            <button
              onClick={handleTextSubmit}
              disabled={!textInputValue.trim()}
              className="px-4 py-3 bg-neon-blue hover:bg-blue-600 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg text-white transition-colors"
              title="Send"
            >
              <Send className="w-5 h-5" />
            </button>
          </div>
          <button
            onClick={handleDismissTextInput}
            className="text-xs text-gray-500 hover:text-gray-400 transition-colors"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Enhanced Main Voice Button */}
      {showButton && (
        <div className="relative">
          {/* Outer glow ring */}
          <div
            className={`absolute inset-0 rounded-full transition-all duration-500 ${
              showActive
                ? "animate-ping bg-red-400/30 scale-150"
                : "bg-neon-blue/20 scale-125 animate-pulse"
            }`}
          ></div>

          {/* Middle ring */}
          <div
            className={`absolute inset-0 rounded-full transition-all duration-300 ${
              showActive
                ? "bg-red-500/40 scale-110"
                : "bg-neon-blue/30 scale-105"
            }`}
          ></div>

          <button
            onClick={showActive ? handleStop : handleActivate}
            disabled={disabled || isProcessing}
            className={`
            relative w-24 h-24 sm:w-32 sm:h-32 md:w-36 md:h-36 rounded-full 
            flex items-center justify-center shadow-2xl
            transition-all duration-300 transform hover:scale-105 active:scale-95
            focus:outline-none focus:ring-4 focus:ring-opacity-50
            disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none
            touch-manipulation select-none overflow-hidden
            ${
              showActive
                ? "bg-gradient-to-r from-red-500 via-red-600 to-red-700 hover:from-red-600 hover:via-red-700 hover:to-red-800 text-white focus:ring-red-300 shadow-red-500/50"
                : "bg-gradient-to-r from-neon-blue via-blue-500 to-neon-purple hover:from-blue-600 hover:via-blue-600 hover:to-purple-600 text-white focus:ring-blue-300 shadow-neon-blue/50"
            }
          `}
            title={showActive ? "Stop Recording" : "Start Voice Input"}
            data-testid="smart-voice-button"
          >
            {/* Inner gradient overlay */}
            <div className="absolute inset-0 bg-gradient-to-r from-white/10 via-transparent to-white/5 rounded-full"></div>

            {/* Icon */}
            <ClientOnly fallback={<div className="w-8 h-8 sm:w-12 sm:h-12" />}>
              {isProcessing || isProcessingRecording ? (
                <Loader className="w-8 h-8 sm:w-12 sm:h-12 md:w-14 md:h-14 animate-spin relative z-10" />
              ) : showActive ? (
                <Square className="w-8 h-8 sm:w-12 sm:h-12 md:w-14 md:h-14 relative z-10" />
              ) : (
                <Mic className="w-8 h-8 sm:w-12 sm:h-12 md:w-14 md:h-14 relative z-10" />
              )}
            </ClientOnly>
            {/* Activity indicator */}
            {showActive && (
              <div className="absolute -top-2 -right-2 w-6 h-6 bg-red-400 rounded-full animate-ping z-20" />
            )}

            {/* Offline indicator */}
            {!isOnline && (
              <div className="absolute -bottom-2 -right-2 w-6 h-6 bg-orange-500 rounded-full flex items-center justify-center z-20 shadow-lg">
                <WifiOff className="w-3 h-3 text-white" />
              </div>
            )}
          </button>
        </div>
      )}

      {/* Status Display */}
      <div className="text-center" aria-live="polite" role="status">
        <div className={`text-sm font-medium ${getStatusColor()}`}>
          {getStatusMessage()}
        </div>

        {currentTranscript && (
          <div className="mt-2 p-3 bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-700 rounded-lg max-w-xs sm:max-w-md mx-auto">
            <p className="text-sm text-blue-800 dark:text-blue-200 text-center">
              "{currentTranscript}"
            </p>
          </div>
        )}

        {!showActive && !isOnline && (
          <div className="mt-2 text-xs text-orange-600 dark:text-orange-400">
            Offline mode - recording will be processed locally
          </div>
        )}
      </div>

      {/* Method indicator (for debugging - can be removed) */}
      {inputMethod && (
        <div className="text-xs text-gray-400 bg-gray-100 dark:bg-gray-800 px-2 py-1 rounded">
          Using:{" "}
          {inputMethod === "realtime"
            ? "Real-time Recognition"
            : "Recording Mode"}
        </div>
      )}
    </div>
  );
}
