import React, { useState, useCallback, useRef, useEffect } from "react";
import {
  Mic,
  MicOff,
  Square,
  Play,
  Pause,
  Settings,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useVoiceRecording } from "@/hooks/useVoiceRecording";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import { AudioChunk } from "@/types";
import { audioFeedback } from "@/utils/audioFeedback";
import ClientOnly from "./ClientOnly";

interface VoiceRecorderProps {
  onTranscription?: (text: string) => void;
  onAudioData?: (audioData: Float32Array) => void;
  onError?: (error: Error) => void;
  isProcessing?: boolean;
  disabled?: boolean;
  maxDuration?: number;
  className?: string;
}

export default function VoiceRecorder({
  onTranscription,
  onAudioData,
  onError,
  isProcessing = false,
  disabled = false,
  maxDuration = 300000, // 5 minutes
  className = "",
}: VoiceRecorderProps) {
  const [isRecordingComplete, setIsRecordingComplete] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [hasShownTip, setHasShownTip] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const recordingStartedRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const silenceTimerRef = useRef<number>(0);
  const SILENCE_TIMEOUT = 800;
  const SILENCE_THRESHOLD = parseFloat(localStorage.getItem("vad_threshold") || "0.02");

  const { preferences, updatePreference } = useUserPreferences();

  const handleAudioChunk = useCallback((chunk: AudioChunk) => {
    // Handle real-time audio chunks here if needed
    // For example, you could send chunks to STT worker for real-time transcription
    if (chunk.isLast) {
      setIsRecordingComplete(true);
    }
  }, []);

  const handleRecordingComplete = useCallback(
    async (audioData: Float32Array, _sampleRate?: number) => {
      setIsRecordingComplete(true);
      recordingStartedRef.current = false;

      // Play success sound
      if (preferences.audioFeedbackEnabled) {
        await audioFeedback.playRecordingStop();
      }

      console.log("VoiceRecorder: Recording completed with audio data:", {
        type: typeof audioData,
        isFloat32Array: audioData instanceof Float32Array,
        length: audioData ? audioData.length : 0,
        firstFewSamples: audioData ? Array.from(audioData.slice(0, 10)) : [],
        hasNonZeroData: audioData
          ? Array.from(audioData).some((sample) => Math.abs(sample) > 0.001)
          : false,
      });

      // Smart retry logic for empty audio
      if (
        !audioData ||
        audioData.length === 0 ||
        !Array.from(audioData).some((sample) => Math.abs(sample) > 0.001)
      ) {
        if (retryCount < 2 && preferences.smartRetry) {
          setRetryCount((prev) => prev + 1);
          if (preferences.audioFeedbackEnabled) {
            await audioFeedback.playError();
          }
          // Show helpful tip
          setHasShownTip(true);
          setTimeout(() => setHasShownTip(false), 5000);
          return;
        }
      }

      setRetryCount(0);
      onAudioData?.(audioData);
    },
    [
      onAudioData,
      preferences.audioFeedbackEnabled,
      preferences.smartRetry,
      retryCount,
    ]
  );

  const handleRecordingError = useCallback(
    async (error: Error) => {
      setIsRecordingComplete(false);
      recordingStartedRef.current = false;

      // Play error sound
      if (preferences.audioFeedbackEnabled) {
        await audioFeedback.playError();
      }

      onError?.(error);
    },
    [onError, preferences.audioFeedbackEnabled]
  );

  const {
    recordingState,
    isSupported,
    error,
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    formatDuration,
  } = useVoiceRecording({
    onAudioChunk: handleAudioChunk,
    onRecordingComplete: handleRecordingComplete,
    onError: handleRecordingError,
    maxDuration,
  });

  const handleStartStop = useCallback(async () => {
    if (recordingState.isRecording) {
      stopRecording();
    } else {
      setIsRecordingComplete(false);
      recordingStartedRef.current = true;

      // Play start sound
      if (preferences.audioFeedbackEnabled) {
        await audioFeedback.playRecordingStart();
      }

      startRecording();
    }
  }, [
    recordingState.isRecording,
    startRecording,
    stopRecording,
    preferences.audioFeedbackEnabled,
  ]);

  const handlePauseResume = useCallback(() => {
    if (recordingState.isPaused) {
      resumeRecording();
    } else {
      pauseRecording();
    }
  }, [recordingState.isPaused, pauseRecording, resumeRecording]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);

    if (recordingState.isRecording || recordingState.audioLevel > 0) {
      const centerY = height / 2;
      const level = Math.min(1, recordingState.audioLevel * 10);
      const amplitude = level * (height * 0.4);

      ctx.beginPath();
      ctx.strokeStyle = recordingState.isRecording ? "#00d4ff" : "#666";
      ctx.lineWidth = 2;

      for (let x = 0; x < width; x++) {
        const phase = (x / width) * Math.PI * 4;
        const y = centerY + Math.sin(phase) * amplitude * (x / width);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }, [recordingState.audioLevel, recordingState.isRecording]);

  useEffect(() => {
    if (!recordingState.isRecording) {
      silenceTimerRef.current = 0;
      return;
    }

    if (recordingState.audioLevel < SILENCE_THRESHOLD) {
      if (silenceTimerRef.current === 0) {
        silenceTimerRef.current = Date.now();
      } else if (Date.now() - silenceTimerRef.current > SILENCE_TIMEOUT) {
        silenceTimerRef.current = 0;
        stopRecording();
      }
    } else {
      silenceTimerRef.current = 0;
    }
  }, [recordingState.audioLevel, recordingState.isRecording, stopRecording]);

  if (!isSupported) {
    return (
      <div className={`card ${className}`}>
        <div className="text-center py-6 sm:py-8">
          <ClientOnly
            fallback={<div className="w-8 h-8 sm:w-12 sm:h-12 mx-auto mb-4" />}
          >
            <MicOff className="w-8 h-8 sm:w-12 sm:h-12 mx-auto text-gray-400 mb-4" />
          </ClientOnly>
          <h3 className="text-base sm:text-lg font-medium text-white mb-2">
            Voice Recording Not Supported
          </h3>
          <p className="text-sm sm:text-base text-gray-400">
            Your browser doesn't support voice recording. Please use a modern
            browser like Chrome, Firefox, or Safari.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`card ${className}`}>
      {/* Header */}
      <div className="flex items-center justify-between mb-4 sm:mb-6">
        <h2 className="text-lg sm:text-xl font-semibold text-white">
          Voice Recorder
        </h2>
        {recordingState.isRecording && (
          <div className="flex items-center space-x-2 text-red-400">
            <div className="recording-indicator" />
            <span className="text-xs sm:text-sm font-medium">Recording</span>
          </div>
        )}
      </div>

      {/* Audio Level Visualization */}
      <div className="flex items-center justify-center mb-4 sm:mb-6 h-16 sm:h-20">
        <canvas
          ref={canvasRef}
          width={300}
          height={64}
          className="w-full max-w-xs h-16 rounded-lg"
        />
      </div>

      {/* Duration Display */}
      <div className="text-center mb-4 sm:mb-6">
        <div className="text-xl sm:text-2xl font-mono text-white">
          {formatDuration(recordingState.duration)}
        </div>
        <div className="text-xs sm:text-sm text-gray-400 mt-1">
          {recordingState.isRecording
            ? recordingState.isPaused
              ? "Paused"
              : "Recording..."
            : isRecordingComplete
            ? "Recording complete"
            : "Ready to record"}
        </div>
      </div>

      {/* Controls */}
      <div className="flex items-center justify-center space-x-3 sm:space-x-4">
        {/* Pause/Resume Button */}
        {recordingState.isRecording && (
          <button
            onClick={handlePauseResume}
            disabled={disabled || isProcessing}
            className="btn-secondary min-h-[44px] min-w-[44px] p-2 sm:p-3"
            title={recordingState.isPaused ? "Resume" : "Pause"}
          >
            <ClientOnly fallback={<div className="w-4 h-4" />}>
              {recordingState.isPaused ? (
                <Play className="w-4 h-4 sm:w-5 sm:h-5" />
              ) : (
                <Pause className="w-4 h-4 sm:w-5 sm:h-5" />
              )}
            </ClientOnly>
          </button>
        )}

        {/* Main Record/Stop Button */}
        <button
          onClick={handleStartStop}
          disabled={disabled || isProcessing}
          className={`relative min-h-[44px] min-w-[44px] p-3 sm:p-4 rounded-full transition-all duration-200 ${
            recordingState.isRecording
              ? "bg-red-500 hover:bg-red-600 text-white"
              : "bg-neon-blue hover:bg-neon-blue/80 text-white"
          } ${
            disabled || isProcessing
              ? "opacity-50 cursor-not-allowed"
              : "shadow-lg hover:shadow-xl"
          }`}
          title={
            recordingState.isRecording ? "Stop Recording" : "Start Recording"
          }
        >
          <ClientOnly fallback={<div className="w-5 h-5 sm:w-6 sm:h-6" />}>
            {recordingState.isRecording ? (
              <Square className="w-5 h-5 sm:w-6 sm:h-6" />
            ) : (
              <Mic className="w-5 h-5 sm:w-6 sm:h-6" />
            )}
          </ClientOnly>
          {recordingState.isRecording && (
            <div className="absolute inset-0 rounded-full bg-red-500 animate-ping opacity-25" />
          )}
        </button>
      </div>

      {/* Status Messages */}
      {error && (
        <div className="mt-3 sm:mt-4 p-3 bg-red-900/20 border border-red-500/30 rounded-lg">
          <div className="flex items-center space-x-2">
            <ClientOnly fallback={<div className="w-4 h-4" />}>
              <MicOff className="w-4 h-4 text-red-400" />
            </ClientOnly>
            <span className="text-xs sm:text-sm text-red-300">{error}</span>
          </div>
        </div>
      )}

      {isProcessing && (
        <div className="mt-3 sm:mt-4 p-3 bg-neon-blue/10 border border-neon-blue/30 rounded-lg">
          <div className="flex items-center space-x-2">
            <div className="animate-spin rounded-full h-4 w-4 border-2 border-neon-blue border-t-transparent" />
            <span className="text-xs sm:text-sm text-neon-blue">
              Processing audio...
            </span>
          </div>
        </div>
      )}

      {/* Progress Bar for Max Duration */}
      {recordingState.isRecording && maxDuration && (
        <div className="mt-3 sm:mt-4">
          <div className="flex justify-between text-xs text-gray-400 mb-1">
            <span>Duration</span>
            <span>
              {Math.round((recordingState.duration / maxDuration) * 100)}%
            </span>
          </div>
          <div className="w-full bg-dark-700 rounded-full h-2">
            <div
              className={`h-2 rounded-full transition-all duration-300 progress-bar-dynamic ${
                recordingState.duration / maxDuration > 0.9
                  ? "bg-red-500"
                  : recordingState.duration / maxDuration > 0.7
                  ? "bg-neon-yellow"
                  : "bg-neon-green"
              }`}
              style={{
                width: `${Math.min(
                  (recordingState.duration / maxDuration) * 100,
                  100
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Help Text */}
      {!recordingState.isRecording && !isRecordingComplete && (
        <div className="mt-3 sm:mt-4 text-center">
          <p className="text-xs sm:text-sm text-gray-400">
            Click the microphone to start recording your voice
          </p>
        </div>
      )}
    </div>
  );
}
