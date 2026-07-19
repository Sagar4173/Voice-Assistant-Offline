import React, { useState, useCallback, useRef, useEffect } from "react";
import {
  Mic,
  Square,
  Loader,
  WifiOff,
  AlertTriangle,
  Send,
  X,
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
  sttProcessAudio?: (
    audioData: Float32Array,
    sampleRate?: number,
  ) => Promise<string>;
  sttStatus?: string;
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
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [pendingTranscript, setPendingTranscript] = useState<string | null>(null);
  const [sttError, setSttError] = useState<string | null>(null);
  const [showTextInput, setShowTextInput] = useState(false);
  const [textInputValue, setTextInputValue] = useState("");
  const { preferences } = useUserPreferences();
  const { isOnline } = useOfflineStatus();

  const hasMic =
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== "undefined";

  const recordingStartTimeRef = useRef(0);
  const MIN_RECORDING_DURATION_MS = 1500;

  const recordingCallbacksRef = useRef({
    onComplete: async (_data: Float32Array, _rate: number) => {},
    onError: (_err: Error) => {},
  });

  const {
    recordingState,
    startRecording,
    stopRecording,
  } = useVoiceRecording({
    onRecordingComplete: (data, rate) =>
      recordingCallbacksRef.current.onComplete(data, rate),
    onError: (err) => recordingCallbacksRef.current.onError(err),
    vadThreshold: preferences.vadThreshold,
  });

  useEffect(() => {
    async function processAudio(
      data: Float32Array,
      sampleRate: number,
    ): Promise<string> {
      if (sttProcessAudio && sttStatus === "ready" && data.length > 0) {
        let maxSample = 0;
        for (let i = 0; i < data.length; i++) {
          const abs = Math.abs(data[i]);
          if (abs > maxSample) maxSample = abs;
        }
        let audio = data;
        if (maxSample > 0 && maxSample < 0.15) {
          const gain = 0.3 / maxSample;
          audio = new Float32Array(data.length);
          for (let i = 0; i < data.length; i++) audio[i] = data[i] * gain;
        }
        const text = await sttProcessAudio(audio, sampleRate);
        if (text && text.trim()) {
          return text
            .replace(/\[[A-Z_]+\]/g, "")
            .replace(/^[\s.,!?;:]+$/, "")
            .trim();
        }
      }
      return "";
    }

    async function onRecordingComplete(
      audioData: Float32Array,
      sampleRate: number,
    ) {
      if (audioData.length === 0) {
        setSttError("No audio captured. Please try again.");
        setIsRecording(false);
        return;
      }
      setIsTranscribing(true);
      setSttError(null);
      try {
        const transcript = await processAudio(audioData, sampleRate);
        if (transcript) {
          setPendingTranscript(transcript);
        } else {
          setSttError("Could not understand audio. Please try again.");
          setShowTextInput(true);
        }
      } catch (err) {
        setSttError((err as Error).message);
        setShowTextInput(true);
      } finally {
        setIsTranscribing(false);
        setIsRecording(false);
      }
    }

    function onRecordingError(err: Error) {
      setSttError(err.message);
      setIsRecording(false);
      onError?.(err);
    }

    recordingCallbacksRef.current = {
      onComplete: onRecordingComplete,
      onError: onRecordingError,
    };
  }, [sttProcessAudio, sttStatus]);

  const handleActivate = useCallback(async () => {
    if (isRecording || isTranscribing || isProcessing || disabled) return;
    setPendingTranscript(null);
    setSttError(null);
    setShowTextInput(false);
    if (preferences.audioFeedbackEnabled) {
      await audioFeedback.playRecordingStart();
    }
    recordingStartTimeRef.current = Date.now();
    setIsRecording(true);
    startRecording();
  }, [
    isRecording,
    isTranscribing,
    isProcessing,
    disabled,
    preferences.audioFeedbackEnabled,
    startRecording,
  ]);

  const handleStop = useCallback(async () => {
    if (!recordingState.isRecording) return;
    const elapsed = Date.now() - recordingStartTimeRef.current;
    if (elapsed < MIN_RECORDING_DURATION_MS) return;
    if (preferences.audioFeedbackEnabled) {
      await audioFeedback.playRecordingStop();
    }
    stopRecording();
  }, [recordingState.isRecording, preferences.audioFeedbackEnabled, stopRecording]);

  const handleSendTranscript = useCallback(() => {
    if (pendingTranscript) {
      onTranscription?.(pendingTranscript);
      setPendingTranscript(null);
    }
  }, [pendingTranscript, onTranscription]);

  const handleCancelTranscript = useCallback(() => {
    setPendingTranscript(null);
    setSttError(null);
    setShowTextInput(false);
  }, []);

  const handleTextSubmit = useCallback(() => {
    const text = textInputValue.trim();
    if (text) {
      onTranscription?.(text);
      setTextInputValue("");
      setShowTextInput(false);
      setSttError(null);
    }
  }, [textInputValue, onTranscription]);

  const isBusy = isRecording || isTranscribing || isProcessing;

  const statusText = pendingTranscript
    ? ""
    : isTranscribing
      ? "Transcribing..."
      : isRecording
        ? "Recording... tap to stop"
        : sttError || showTextInput
          ? ""
          : "Tap to speak";

  // Waveform bars
  const NUM_BARS = 32;
  const audioLevel = recordingState.audioLevel;
  const waveformBars = Array.from({ length: NUM_BARS }, (_, i) => {
    const phase = (i / NUM_BARS) * Math.PI * 2;
    const variation = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(phase));
    const height = isRecording ? Math.max(2, audioLevel * 36 * variation) : 0;
    return height;
  });

  if (!hasMic) {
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

  if (compact) {
    return (
      <button
        onClick={
          pendingTranscript
            ? handleSendTranscript
            : isRecording
              ? handleStop
              : handleActivate
        }
        disabled={disabled || isTranscribing || isProcessing}
        className={`relative p-2.5 rounded-xl transition-all duration-200 focus:outline-none disabled:opacity-40 disabled:cursor-not-allowed ${
          isRecording
            ? "bg-red-500 hover:bg-red-600 text-white shadow-lg shadow-red-500/30"
            : pendingTranscript
              ? "bg-green-500 hover:bg-green-600 text-white shadow-lg shadow-green-500/30"
              : "bg-dark-700/60 hover:bg-dark-600/60 text-gray-400 hover:text-neon-blue border border-dark-600/30 hover:border-neon-blue/30"
        } ${className}`}
        title={
          pendingTranscript
            ? "Send message"
            : isRecording
              ? "Stop recording"
              : "Voice Input"
        }
      >
        <ClientOnly fallback={<div className="w-5 h-5" />}>
          {isTranscribing ? (
            <Loader className="w-5 h-5 animate-spin" />
          ) : isRecording ? (
            <Square className="w-5 h-5" />
          ) : pendingTranscript ? (
            <Send className="w-5 h-5" />
          ) : (
            <Mic className="w-5 h-5" />
          )}
        </ClientOnly>
        {isRecording && (
          <div className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-red-400 rounded-full animate-ping" />
        )}
      </button>
    );
  }

  return (
    <div className={`flex flex-col items-center space-y-6 ${className}`}>
      {/* Transcript confirmation card */}
      {pendingTranscript && (
        <div className="w-full max-w-md mx-auto animate-slide-up">
          <div className="p-4 bg-dark-800 border border-neon-blue/30 rounded-xl shadow-lg">
            <p className="text-xs text-gray-400 uppercase tracking-wider mb-2">
              You said
            </p>
            <p className="text-white text-base mb-4 leading-relaxed">
              {pendingTranscript}
            </p>
            <div className="flex gap-2">
              <button
                onClick={handleSendTranscript}
                className="flex-1 px-4 py-2.5 bg-neon-blue hover:bg-blue-600 rounded-lg text-white font-medium transition-colors flex items-center justify-center gap-2"
              >
                <Send className="w-4 h-4" />
                Send
              </button>
              <button
                onClick={handleCancelTranscript}
                className="px-4 py-2.5 bg-dark-700 hover:bg-dark-600 rounded-lg text-gray-300 hover:text-white transition-colors border border-dark-600 flex items-center justify-center gap-2"
              >
                <X className="w-4 h-4" />
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Text input fallback */}
      {showTextInput && !pendingTranscript && (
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
            >
              <Send className="w-5 h-5" />
            </button>
          </div>
          <button
            onClick={() => setShowTextInput(false)}
            className="text-xs text-gray-500 hover:text-gray-400 transition-colors"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Main voice button */}
      {!pendingTranscript && !showTextInput && (
        <div className="relative">
          {/* Outer glow ring */}
          <div
            className={`absolute inset-0 rounded-full transition-all duration-500 ${
              isRecording
                ? "animate-ping bg-red-400/30 scale-150"
                : "bg-neon-blue/20 scale-125 animate-pulse"
            }`}
          />

          {/* Middle ring */}
          <div
            className={`absolute inset-0 rounded-full transition-all duration-300 ${
              isRecording
                ? "bg-red-500/40 scale-110"
                : "bg-neon-blue/30 scale-105"
            }`}
          />

          {/* Waveform bars around the button during recording */}
          {isRecording && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="relative w-44 h-44">
                {waveformBars.map((height, i) => {
                  const angle = (i / NUM_BARS) * 360;
                  return (
                    <div
                      key={i}
                      className="absolute left-1/2 bottom-1/2 transition-all duration-75"
                      style={{
                        height: `${Math.max(height, 2)}px`,
                        width: "3px",
                        backgroundColor: `rgba(239, 68, 68, ${0.2 + audioLevel * 0.8})`,
                        borderRadius: "2px",
                        transformOrigin: "bottom center",
                        transform: `translateX(-50%) rotate(${angle}deg)`,
                      }}
                    />
                  );
                })}
              </div>
            </div>
          )}

          <button
            onClick={isRecording ? handleStop : handleActivate}
            disabled={disabled || isTranscribing || isProcessing}
            className={`
              relative w-24 h-24 sm:w-32 sm:h-32 md:w-36 md:h-36 rounded-full
              flex items-center justify-center shadow-2xl
              transition-all duration-300 transform hover:scale-105 active:scale-95
              focus:outline-none focus:ring-4 focus:ring-opacity-50
              disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none
              touch-manipulation select-none overflow-hidden
              ${
                isRecording
                  ? "bg-gradient-to-r from-red-500 via-red-600 to-red-700 hover:from-red-600 hover:via-red-700 hover:to-red-800 text-white focus:ring-red-300 shadow-red-500/50"
                  : "bg-gradient-to-r from-neon-blue via-blue-500 to-neon-purple hover:from-blue-600 hover:via-blue-600 hover:to-purple-600 text-white focus:ring-blue-300 shadow-neon-blue/50"
              }
            `}
            title={isRecording ? "Stop Recording" : "Start Voice Input"}
            data-testid="smart-voice-button"
          >
            <div className="absolute inset-0 bg-gradient-to-r from-white/10 via-transparent to-white/5 rounded-full" />

            <ClientOnly fallback={<div className="w-8 h-8 sm:w-12 sm:h-12" />}>
              {isTranscribing ? (
                <Loader className="w-8 h-8 sm:w-12 sm:h-12 md:w-14 md:h-14 animate-spin relative z-10" />
              ) : isRecording ? (
                <Square className="w-8 h-8 sm:w-12 sm:h-12 md:w-14 md:h-14 relative z-10" />
              ) : (
                <Mic className="w-8 h-8 sm:w-12 sm:h-12 md:w-14 md:h-14 relative z-10" />
              )}
            </ClientOnly>

            {!isOnline && !isRecording && (
              <div className="absolute -bottom-2 -right-2 w-6 h-6 bg-orange-500 rounded-full flex items-center justify-center z-20 shadow-lg">
                <WifiOff className="w-3 h-3 text-white" />
              </div>
            )}
          </button>
        </div>
      )}

      {/* Status display */}
      {(statusText || (!isBusy && !isOnline)) && (
        <div className="text-center" aria-live="polite" role="status">
          {statusText && (
            <div
              className={`text-sm font-medium ${
                isRecording
                  ? "text-red-600"
                  : isTranscribing
                    ? "text-blue-600 animate-pulse"
                    : "text-gray-500"
              }`}
            >
              {statusText}
            </div>
          )}
          {!isBusy && !isOnline && (
            <div className="mt-2 text-xs text-orange-600 dark:text-orange-400">
              Offline mode — all processing is on-device
            </div>
          )}
        </div>
      )}
    </div>
  );
}
