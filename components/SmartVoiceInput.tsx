import React, { useState, useCallback, useRef, useEffect } from "react";
import {
  Mic,
  Square,
  WifiOff,
  AlertTriangle,
  Send,
  X,
} from "lucide-react";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import { audioFeedback } from "@/utils/audioFeedback";
import { webSpeechSTT } from "@/utils/webSpeechSTT";
import { useVoiceRecording } from "@/hooks/useVoiceRecording";
import {
  describeEmptyTranscript,
  describeShortRecording,
  describeSilentCapture,
  describeSttFailure,
  describeUnrecognizedSpeech,
  sttEngineForStatus,
  type SilentCaptureReason,
} from "@/utils/sttMessages";
import { prepareCaptureForWhisper } from "@/utils/audioUtils";
import { waitForSttReady } from "@/utils/sttReadiness";
import {
  isNonSpeechTranscript,
  stripNonSpeechCaptions,
} from "@/utils/transcriptReview";
import {
  MIN_RECORDING_DURATION_MS,
  decideRecordingStop,
} from "@/utils/recordingSession";
import ClientOnly from "./ClientOnly";
import { webSpeechFallbackAllowed } from "@/utils/webSpeechPolicy";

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
  sttError?: string | null;
  compact?: boolean;
}

function formatTimer(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${min}:${secs.toString().padStart(2, "0")}`;
}

export default function SmartVoiceInput({
  onTranscription,
  onError,
  isProcessing = false,
  disabled = false,
  className = "",
  sttProcessAudio,
  sttStatus,
  sttError: sttEngineError,
  compact = false,
}: SmartVoiceInputProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [pendingTranscript, setPendingTranscript] = useState<string | null>(null);
  const [sttError, setSttError] = useState<string | null>(null);
  const [showTextInput, setShowTextInput] = useState(false);
  const [textInputValue, setTextInputValue] = useState("");
  const [recordingDuration, setRecordingDuration] = useState(0);
  const { preferences } = useUserPreferences();
  const { isOnline } = useOfflineStatus();
  const webSpeechFallbackEnabled = preferences.webSpeechFallbackEnabled === true;

  const hasMic =
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== "undefined";

  const recordingStartTimeRef = useRef(0);
  const durationIntervalRef = useRef<NodeJS.Timeout | null>(null);
  // Set when a stop discards the clip (too short): the audio still arrives from
  // the recorder, and every result callback must ignore it instead of letting
  // an empty-transcript or silence message overwrite the real cause.
  const discardCaptureRef = useRef(false);
  const webSpeechActiveRef = useRef(false);
  // The recording effect captures sttStatus at the time it was created; the ref
  // keeps late messages describing the engine's actual, current state.
  const sttStatusRef = useRef(sttStatus);
  useEffect(() => {
    sttStatusRef.current = sttStatus;
  }, [sttStatus]);
  const isFallbackMode = sttStatus === "fallback";
  const isEnginePreparing =
    sttStatus === "idle" || sttStatus === "initializing" || sttStatus === "loading";
  const isEngineUnavailable = sttStatus === "error";

  const stopDurationTimer = useCallback(() => {
    if (durationIntervalRef.current) {
      clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }
  }, []);

  /**
   * The one terminal cleanup for a capture: timer stopped, indicator off, any
   * message surfaced, and the text input offered as the next step. Every
   * termination path (stop, discard, silence, error, empty audio) goes through
   * it so none can leave the button stuck on "Recording".
   */
  const resetCaptureUi = useCallback(
    (message: string | null) => {
      stopDurationTimer();
      setIsRecording(false);
      setIsTranscribing(false);
      setRecordingDuration(0);
      if (message) {
        setSttError(message);
        setShowTextInput(true);
      }
    },
    [stopDurationTimer],
  );

  const deliverTranscript = useCallback(
    (text: string) => {
      // A caption such as "[Music]" is not speech: it must never reach the draft,
      // the review UI or the LLM.
      if (isNonSpeechTranscript(text)) {
        const message = describeUnrecognizedSpeech(sttStatusRef.current);
        // Compact mode renders only the mic button, so the page's error banner
        // is the only place this can be shown there.
        if (compact) onError?.(new Error(message));
        setSttError(message);
        setShowTextInput(true);
        return;
      }
      const cleaned = stripNonSpeechCaptions(text);
      if (!cleaned) {
        const message = describeUnrecognizedSpeech(sttStatusRef.current);
        if (compact) onError?.(new Error(message));
        setSttError(message);
        setShowTextInput(true);
        return;
      }
      if (compact) {
        // Conversation mode hands the transcript to the page immediately so it
        // appears in the input area for review; a second tap is not a review.
        onTranscription?.(cleaned);
        return;
      }
      setPendingTranscript(cleaned);
    },
    [compact, onError, onTranscription],
  );

  const finishFallbackTranscript = useCallback(
    (transcript: string | null, error: Error | null) => {
      if (discardCaptureRef.current) {
        discardCaptureRef.current = false;
        return;
      }
      setIsTranscribing(false);
      setIsRecording(false);
      setRecordingDuration(0);
      stopDurationTimer();
      if (error) {
        setSttError(describeSttFailure(error, "web-speech"));
        setShowTextInput(true);
        onError?.(error);
        return;
      }
      const text = (transcript || "").trim();
      if (text) {
        deliverTranscript(text);
      } else {
        setSttError(describeEmptyTranscript("fallback"));
        setShowTextInput(true);
      }
    },
    [onError, stopDurationTimer, deliverTranscript],
  );

  const recordingCallbacksRef = useRef({
    onComplete: async (_data: Float32Array, _rate: number) => {},
    onSilent: (_reason: SilentCaptureReason) => {},
    onError: (_err: Error) => {},
  });

  const {
    recordingState,
    startRecording,
    stopRecording,
  } = useVoiceRecording({
    onRecordingComplete: (data, rate) =>
      recordingCallbacksRef.current.onComplete(data, rate),
    onSilentCapture: (reason) =>
      recordingCallbacksRef.current.onSilent(reason),
    onError: (err) => recordingCallbacksRef.current.onError(err),
    vadThreshold: preferences.vadThreshold,
  });

  useEffect(() => {
    async function processAudio(
      data: Float32Array,
      sampleRate: number,
    ): Promise<string> {
      console.log("processAudio: entered", {
        hasStt: !!sttProcessAudio,
        sttStatus: sttStatusRef.current,
        dataLen: data.length,
      });
      if (sttProcessAudio && data.length > 0) {
        // A recording can finish while the model is still initialising. Wait for
        // it rather than discarding the user's speech and calling it silence.
        const ready =
          sttStatusRef.current === "ready" ||
          (await waitForSttReady(() => sttStatusRef.current));
        if (!ready) {
          console.log("processAudio: engine not ready, keeping the reason", {
            sttStatus: sttStatusRef.current,
          });
          return "";
        }

        const prepared = prepareCaptureForWhisper(data);
        console.log("processAudio: capture", {
          peak: prepared.peak,
          gain: prepared.gain,
        });

        const text = await sttProcessAudio(prepared.audio, sampleRate);
        // Captions and cleaning are decided once, in deliverTranscript, so both
        // engines share the same rule. Transcript text is never logged.
        return text ?? "";
      }
      return "";
    }

    async function onRecordingComplete(
      audioData: Float32Array,
      sampleRate: number,
    ) {
      if (discardCaptureRef.current) {
        discardCaptureRef.current = false;
        return;
      }
      if (audioData.length === 0) {
        resetCaptureUi("No audio captured. Please try again.");
        return;
      }
      setIsTranscribing(true);
      setSttError(null);
      try {
        const transcript = await processAudio(audioData, sampleRate);
        if (transcript) {
          deliverTranscript(transcript);
        } else {
          // An empty transcript is reported as its own outcome, naming the
          // engine that produced it rather than claiming success.
          setSttError(describeEmptyTranscript(sttStatusRef.current));
          setShowTextInput(true);
        }
      } catch (err) {
        console.log("onRecordingComplete: caught error", err);
        setSttError(
          describeSttFailure(
            err as Error & { code?: string },
            sttEngineForStatus(sttStatusRef.current),
          ),
        );
        setShowTextInput(true);
      } finally {
        setIsTranscribing(false);
        setIsRecording(false);
      }
    }

    function onSilentCapture(reason: SilentCaptureReason) {
      // A capture with no signal is a microphone problem, not an STT result, so
      // it gets its own message instead of "no speech recognised".
      if (discardCaptureRef.current) {
        discardCaptureRef.current = false;
        return;
      }
      resetCaptureUi(describeSilentCapture(reason));
    }

    function onRecordingError(err: Error) {
      resetCaptureUi(err.message);
      onError?.(err);
    }

    recordingCallbacksRef.current = {
      onComplete: onRecordingComplete,
      onSilent: onSilentCapture,
      onError: onRecordingError,
    };
  }, [
    sttProcessAudio,
    sttStatus,
    onError,
    webSpeechFallbackEnabled,
    isOnline,
    sttEngineError,
    resetCaptureUi,
    deliverTranscript,
  ]);

  const handleActivate = useCallback(async () => {
    if (isRecording || isTranscribing || isProcessing || disabled) return;
    discardCaptureRef.current = false;
    setPendingTranscript(null);
    setSttError(null);
    setShowTextInput(false);
    setRecordingDuration(0);

    if (isEngineUnavailable) {
      setSttError(
        webSpeechFallbackEnabled
          ? webSpeechSTT.isSupported()
            ? "Speech engine unavailable. Check the connection and try again."
            : "Speech recognition is not available in this browser. Use the text input instead."
          : sttEngineError ||
            "The local Whisper model is unavailable. Install it from Settings, then try again.",
      );
      setShowTextInput(true);
      return;
    }

    if (preferences.audioFeedbackEnabled) {
      await audioFeedback.playRecordingStart();
    }
    recordingStartTimeRef.current = Date.now();
    setIsRecording(true);

    if (isFallbackMode) {
      const fallbackAllowed = webSpeechFallbackAllowed({
        enabled: webSpeechFallbackEnabled,
        online: isOnline,
        supported: webSpeechSTT.isSupported(),
      });
      if (!fallbackAllowed) {
        // Opt-out or offline: never switch engines silently. Stop with the
        // real STT error so the cause (missing or corrupt Whisper) is visible.
        setSttError(
          sttEngineError ||
            (!isOnline
              ? "Speech recognition is offline. The local Whisper model is required — install it from Settings."
              : "The local Whisper model is unavailable. Install it from Settings, then try again."),
        );
        setIsRecording(false);
        setShowTextInput(true);
        return;
      }
      // Whisper is unavailable and the user opted in: Web Speech API needs a
      // live mic stream, so it runs its own recognition session instead of
      // MediaRecorder.
      webSpeechActiveRef.current = true;
      durationIntervalRef.current = setInterval(() => {
        setRecordingDuration(Date.now() - recordingStartTimeRef.current);
      }, 200);
      webSpeechSTT
        .recognizeLive()
        .then((result) => finishFallbackTranscript(result.text, null))
        .catch((err: Error) => finishFallbackTranscript(null, err))
        .finally(() => {
          webSpeechActiveRef.current = false;
        });
      return;
    }

    startRecording();

    durationIntervalRef.current = setInterval(() => {
      setRecordingDuration(Date.now() - recordingStartTimeRef.current);
    }, 200);
  }, [
    isRecording,
    isTranscribing,
    isProcessing,
    disabled,
    isFallbackMode,
    isEngineUnavailable,
    preferences.audioFeedbackEnabled,
    startRecording,
    finishFallbackTranscript,
    webSpeechFallbackEnabled,
    isOnline,
    sttEngineError,
  ]);

  const handleStop = useCallback(async () => {
    if (!recordingState.isRecording && !webSpeechActiveRef.current) return;
    const decision = decideRecordingStop(
      Date.now() - recordingStartTimeRef.current,
    );
    if (preferences.audioFeedbackEnabled) {
      await audioFeedback.playRecordingStop();
    }
    stopDurationTimer();

    if (decision.discard) {
      // Too short to transcribe — but the capture still has to end. Returning
      // here without stopping the recorder is what left the microphone open,
      // the timer ticking and the button stuck on "Recording".
      discardCaptureRef.current = true;
      if (webSpeechActiveRef.current) {
        webSpeechActiveRef.current = false;
        webSpeechSTT.stop();
      } else {
        stopRecording();
      }
      resetCaptureUi(describeShortRecording(decision.elapsedMs));
      return;
    }

    discardCaptureRef.current = false;
    if (isFallbackMode) {
      setIsTranscribing(true);
      webSpeechSTT.stop();
      return;
    }
    stopRecording();
  }, [
    recordingState.isRecording,
    isFallbackMode,
    preferences.audioFeedbackEnabled,
    stopRecording,
    stopDurationTimer,
    resetCaptureUi,
  ]);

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

  useEffect(() => {
    return () => {
      if (durationIntervalRef.current) {
        clearInterval(durationIntervalRef.current);
      }
      webSpeechSTT.stop();
    };
  }, []);

  if (!hasMic) {
    if (compact) return null;
    return (
      <div className={`text-center py-8 ${className}`}>
        <div className="w-16 h-16 mx-auto bg-dark-700 rounded-full flex items-center justify-center mb-4">
          <Mic className="w-8 h-8 text-gray-400" />
        </div>
        <h3 className="text-lg font-medium text-white mb-2">
          Voice Input Not Available
        </h3>
        <p className="text-gray-400 text-sm">
          Your browser doesn't support voice input. Please use a modern browser
          like Chrome, Edge, or Safari.
        </p>
      </div>
    );
  }

  // ======================== COMPACT MODE ========================
  if (compact) {
    return (
      <button
        onClick={
          isTranscribing ? undefined : isRecording ? handleStop : handleActivate
        }
        disabled={disabled || isTranscribing || isProcessing || isEnginePreparing}
        className={`relative min-h-[44px] min-w-[44px] p-2.5 rounded-xl transition-all duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-neon-blue/70 disabled:opacity-40 disabled:cursor-not-allowed ${
          isRecording
            ? "bg-red-500 hover:bg-red-600 text-white shadow-lg shadow-red-500/30"
            : isTranscribing
              ? "bg-neon-purple/40 text-neon-purple border border-neon-purple/30"
              : "bg-dark-700/60 hover:bg-dark-600/60 text-gray-400 hover:text-neon-blue border border-dark-600/30 hover:border-neon-blue/30"
        } ${className}`}
        aria-label={
          isTranscribing
            ? "Transcribing voice input"
            : isRecording
              ? "Stop recording"
              : "Start voice input"
        }
        title={
          isTranscribing
            ? "Transcribing..."
            : isEnginePreparing
              ? "Preparing speech engine..."
              : isRecording
                ? "Stop recording"
                : "Voice Input"
        }
      >
        <ClientOnly fallback={<div className="w-5 h-5" />}>
          {isTranscribing ? (
            <div className="relative w-5 h-5 flex items-center justify-center">
              <div className="w-3.5 h-3.5 border-2 border-neon-purple/40 border-t-neon-purple rounded-full animate-scan-rotate" />
            </div>
          ) : isRecording ? (
            <Square className="w-5 h-5" />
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

  // ======================== FULL MODE ========================
  return (
    <div className={`flex flex-col items-center space-y-6 ${className}`}>
      {/* RESULT: Transcript confirmation card */}
      {pendingTranscript && (
        <div className="w-full max-w-md mx-auto animate-transcript-slide-up">
          <div className="p-5 bg-dark-800/80 backdrop-blur-xl border border-neon-blue/20 rounded-2xl shadow-xl">
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">
              You said
            </p>
            <p className="text-white text-base mb-5 leading-relaxed">
              {pendingTranscript}
            </p>
            <div className="flex gap-3">
              <button
                onClick={handleSendTranscript}
                className="flex-1 px-5 py-2.5 bg-gradient-to-r from-neon-blue to-neon-purple hover:from-blue-600 hover:to-purple-600 rounded-xl text-white font-medium transition-all duration-200 flex items-center justify-center gap-2 shadow-lg"
              >
                <Send className="w-4 h-4" />
                Send
              </button>
              <button
                onClick={handleCancelTranscript}
                className="px-5 py-2.5 bg-dark-700/60 hover:bg-dark-600/60 rounded-xl text-gray-400 hover:text-white transition-all duration-200 border border-dark-600/50 flex items-center justify-center gap-2"
              >
                <X className="w-4 h-4" />
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ERROR: Text input fallback */}
      {showTextInput && !pendingTranscript && (
        <div className="w-full max-w-md mx-auto space-y-3 animate-fade-in-up">
          {sttError && (
            <div className="flex items-start gap-3 p-3.5 bg-amber-500/10 border border-amber-500/20 rounded-xl">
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
              className="flex-1 px-4 py-3 bg-dark-800/60 backdrop-blur-sm border border-dark-600/50 rounded-xl text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-neon-blue/30 focus:border-neon-blue/50"
              autoFocus
            />
            <button
              onClick={handleTextSubmit}
              disabled={!textInputValue.trim()}
              className="px-4 py-3 bg-gradient-to-r from-neon-blue to-neon-purple hover:from-blue-600 hover:to-purple-600 disabled:opacity-40 disabled:cursor-not-allowed rounded-xl text-white transition-all duration-200"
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
        <div className="relative flex flex-col items-center">
          {/* RECORDING: concentric pulse rings + timer */}
          {isRecording && (
            <>
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="relative w-52 h-52">
                  <div className="absolute inset-0 rounded-full border-2 border-red-400/40 animate-ring-expand" />
                  <div className="absolute inset-0 rounded-full border-2 border-red-400/30 animate-ring-expand-delayed" />
                  <div className="absolute inset-0 rounded-full border-2 border-red-400/20 animate-ring-expand-slow" />
                  <div className="absolute inset-4 rounded-full bg-red-500/10 blur-xl" />
                </div>
              </div>
              <div className="absolute -bottom-12 left-1/2 -translate-x-1/2 flex items-center gap-1.5">
                <div className="w-1.5 h-1.5 rounded-full bg-red-500 animate-recording-timer-pulse" />
                <span className="text-sm font-mono text-red-400 tabular-nums">
                  {formatTimer(recordingDuration)}
                </span>
              </div>
            </>
          )}

          {/* PROCESSING: scanning ring + dots */}
          {isTranscribing && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="relative w-48 h-48">
                <div className="absolute inset-0 rounded-full border-2 border-transparent border-t-neon-purple/60 border-r-neon-purple/30 animate-scan-rotate" />
                <div className="absolute inset-3 rounded-full border border-neon-purple/10" />
                <div className="absolute inset-6 rounded-full bg-neon-purple/5 blur-lg" />
              </div>
            </div>
          )}

          <button
            onClick={
              isRecording
                ? handleStop
                : handleActivate
            }
            disabled={disabled || isTranscribing || isProcessing || isEnginePreparing}
            className={`
              relative w-24 h-24 sm:w-32 sm:h-32 md:w-36 md:h-36 rounded-full
              flex items-center justify-center shadow-2xl
              transition-all duration-500 transform hover:scale-105 active:scale-95
              focus:outline-none focus:ring-4 focus:ring-opacity-50
              disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none
              touch-manipulation select-none overflow-hidden
              ${
                isRecording
                  ? "bg-gradient-to-r from-red-500 via-red-600 to-red-700 hover:from-red-600 hover:via-red-700 hover:to-red-800 text-white focus:ring-red-300 shadow-red-500/50"
                  : isTranscribing
                    ? "animate-shimmer-purple text-neon-purple focus:ring-neon-purple/30 shadow-neon-purple/30"
                    : "bg-gradient-to-r from-neon-blue via-blue-500 to-neon-purple hover:from-blue-600 hover:via-blue-600 hover:to-purple-600 text-white focus:ring-blue-300 shadow-neon-blue/50"
              }
            `}
            title={
              isRecording
                ? "Stop Recording"
                : isTranscribing
                  ? "Transcribing..."
                  : isEnginePreparing
                    ? "Preparing speech engine..."
                    : isFallbackMode
                      ? "Start Voice Input (Web Speech)"
                      : "Start Voice Input"
            }
            data-testid="smart-voice-button"
          >
            {!isRecording && !isTranscribing && (
              <div className="absolute inset-0 bg-gradient-to-r from-white/10 via-transparent to-white/5 rounded-full" />
            )}

            <ClientOnly fallback={<div className="w-8 h-8 sm:w-12 sm:h-12" />}>
              {isTranscribing ? (
                <div className="flex items-center justify-center gap-1 relative z-10">
                  <div className="w-2 h-2 bg-neon-purple rounded-full animate-dot-pulse" />
                  <div className="w-2 h-2 bg-neon-purple rounded-full animate-dot-pulse-2" />
                  <div className="w-2 h-2 bg-neon-purple rounded-full animate-dot-pulse-3" />
                </div>
              ) : isRecording ? (
                <Square className="w-7 h-7 sm:w-10 sm:h-10 md:w-12 md:h-12 relative z-10" />
              ) : (
                <Mic className="w-7 h-7 sm:w-10 sm:h-10 md:w-12 md:h-12 relative z-10" />
              )}
            </ClientOnly>
          </button>

          {/* Status labels */}
          <div className="text-center mt-4" aria-live="polite" role="status">
            {isTranscribing ? (
              <div className="flex items-center justify-center gap-2">
                <span className="text-sm font-medium text-neon-purple animate-pulse">
                  Transcribing
                </span>
                <span className="flex gap-0.5">
                  <span className="w-1 h-1 bg-neon-purple rounded-full animate-dot-pulse" />
                  <span className="w-1 h-1 bg-neon-purple rounded-full animate-dot-pulse-2" />
                  <span className="w-1 h-1 bg-neon-purple rounded-full animate-dot-pulse-3" />
                </span>
              </div>
            ) : isRecording ? (
              <div className="flex items-center justify-center gap-2">
                <div className="w-1.5 h-1.5 bg-red-500 rounded-full animate-recording-timer-pulse" />
                <span className="text-sm font-medium text-red-400">
                  Recording
                </span>
              </div>
            ) : isEnginePreparing ? (
              <span className="text-sm text-gray-400 font-medium animate-pulse">
                Preparing speech engine
              </span>
            ) : (
              <span className="text-sm text-gray-500 font-medium animate-breathe-subtle">
                {isFallbackMode ? "Tap to speak (Web Speech)" : "Tap to speak"}
              </span>
            )}
          </div>

          {!isOnline && !isRecording && !isTranscribing && (
            <div className="mt-3 flex items-center gap-1.5 text-xs text-orange-400/70">
              <WifiOff className="w-3 h-3" />
              <span>Offline mode</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
