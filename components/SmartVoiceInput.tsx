import React, { useState, useCallback, useRef, useEffect } from "react";
import { Mic, Square, Send, X } from "lucide-react";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import { Button } from "@/components/ui/Button";
import { cn } from "@/components/ui/cn";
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
import { normalizeAudioLevel } from "@/utils/voiceLevel";
import ClientOnly from "./ClientOnly";
import { webSpeechFallbackAllowed } from "@/utils/webSpeechPolicy";
import { VoiceControl, type VoiceControlMode } from "./voice/VoiceControl";
import { TranscriptReview } from "./voice/TranscriptReview";
import { VoiceErrorNotice } from "./voice/VoiceErrorNotice";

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
  // The transcript is a draft the user can correct before it is sent.
  const [draftTranscript, setDraftTranscript] = useState("");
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
      setDraftTranscript(cleaned);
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
    setDraftTranscript("");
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
    const text = draftTranscript.trim();
    if (text) {
      onTranscription?.(text);
    }
    // Cleared before the page reacts: one capture can be sent exactly once.
    setPendingTranscript(null);
    setDraftTranscript("");
  }, [draftTranscript, onTranscription]);

  const handleCancelTranscript = useCallback(() => {
    setPendingTranscript(null);
    setDraftTranscript("");
    setSttError(null);
    setShowTextInput(false);
  }, []);

  const handleRecordAgain = useCallback(() => {
    void handleActivate();
  }, [handleActivate]);

  const handleRetryCapture = useCallback(() => {
    void handleActivate();
  }, [handleActivate]);

  const handleTextSubmit = useCallback(() => {
    const text = textInputValue.trim();
    if (text) {
      onTranscription?.(text);
      setTextInputValue("");
      setShowTextInput(false);
      setSttError(null);
    }
  }, [textInputValue, onTranscription]);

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
      <div className={cn("px-4 py-10 text-center", className)}>
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-line bg-surface-raised">
          <Mic aria-hidden="true" className="h-6 w-6 text-ink-muted" />
        </div>
        <h3 className="font-display text-h3 font-semibold text-ink">
          Voice input is not available
        </h3>
        <p className="mx-auto mt-2 max-w-[42ch] text-small text-ink-muted">
          This browser has no microphone capture. Type your message instead, or
          open the app in a current Chrome, Edge or Safari.
        </p>
      </div>
    );
  }

  const voiceMode: VoiceControlMode = isTranscribing
    ? "processing"
    : isRecording
      ? "recording"
      : isEnginePreparing
        ? "preparing"
        : "idle";
  const liveLevel = isRecording ? recordingState.audioLevel : 0;
  const compactLevel = Math.max(0.04, normalizeAudioLevel(liveLevel));

  // ======================== COMPACT MODE ========================
  if (compact) {
    return (
      <button
        type="button"
        onClick={
          isTranscribing ? undefined : isRecording ? handleStop : handleActivate
        }
        disabled={disabled || isTranscribing || isProcessing || isEnginePreparing}
        className={cn(
          "relative min-h-[44px] min-w-[44px] overflow-hidden rounded-control border p-2.5",
          "transition-colors duration-fast ease-token-out",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
          "disabled:pointer-events-none disabled:opacity-45",
          isRecording
            ? "border-transparent bg-danger-solid text-danger-fg"
            : isTranscribing
              ? "border-accent bg-accent-soft text-accent-strong"
              : "border-line bg-surface text-ink-muted hover:border-line-strong hover:text-ink",
          className,
        )}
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
                ? `Stop recording · ${formatTimer(recordingDuration)}`
                : "Voice Input"
        }
      >
        <ClientOnly fallback={<div className="h-5 w-5" />}>
          {isTranscribing ? (
            <div className="relative flex h-5 w-5 items-center justify-center">
              <div className="h-3.5 w-3.5 rounded-full border-2 border-line border-t-accent animate-scan-rotate motion-reduce:animate-none" />
            </div>
          ) : isRecording ? (
            <Square aria-hidden="true" className="h-5 w-5" />
          ) : (
            <Mic aria-hidden="true" className="h-5 w-5" />
          )}
        </ClientOnly>
        {/* A thin live level line: the only place the composer can show that
            the microphone is genuinely receiving sound. */}
        {isRecording && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-1 bottom-1 h-0.5 overflow-hidden rounded-chip bg-current/25"
          >
            <span
              className="level-bar block h-full origin-left rounded-chip bg-current transition-transform duration-75 ease-linear motion-reduce:transition-none"
              style={{ transform: `scaleX(${compactLevel.toFixed(3)})` }}
            />
          </span>
        )}
      </button>
    );
  }

  // ======================== FULL MODE ========================
  return (
    <div className={cn("flex flex-col items-center gap-6", className)}>
      {pendingTranscript && (
        <TranscriptReview
          value={draftTranscript}
          onChange={setDraftTranscript}
          onSend={handleSendTranscript}
          onRecordAgain={handleRecordAgain}
          onCancel={handleCancelTranscript}
          isProcessing={isProcessing || disabled}
        />
      )}

      {showTextInput && !pendingTranscript && (
        <div className="w-full max-w-md space-y-3 animate-fade-in-up motion-reduce:animate-none">
          {sttError && (
            <VoiceErrorNotice
              message={sttError}
              onRetry={handleRetryCapture}
              retryingDisabled={isEnginePreparing || isProcessing || disabled}
            />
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
              aria-label="Type what you said"
              className="min-h-[44px] flex-1 rounded-control border border-line bg-surface px-3.5 text-body text-ink transition-colors duration-fast placeholder:text-ink-subtle hover:border-line-strong focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              autoFocus
            />
            <Button
              variant="primary"
              size="md"
              onClick={handleTextSubmit}
              disabled={!textInputValue.trim()}
              aria-label="Send typed text"
              className="px-4"
            >
              <Send aria-hidden="true" className="h-4 w-4" />
            </Button>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowTextInput(false)}
            leadingIcon={<X aria-hidden="true" className="h-4 w-4" />}
          >
            Cancel and use voice
          </Button>
        </div>
      )}

      {!pendingTranscript && !showTextInput && (
        <VoiceControl
          mode={voiceMode}
          level={liveLevel}
          durationLabel={formatTimer(recordingDuration)}
          disabled={disabled || isProcessing || isEnginePreparing}
          onClick={isRecording ? handleStop : handleActivate}
          engineFallback={isFallbackMode}
        />
      )}
    </div>
  );
}
