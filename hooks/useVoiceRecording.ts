import { useState, useRef, useCallback, useEffect } from "react";
import type { RecordingState, AudioConfig, AudioChunk } from "../types";
import { getAudioConfig } from "../utils/audioUtils";
import type { SilentCaptureReason } from "../utils/sttMessages";
import { performanceTracker } from "../utils/performanceTracker";
import {
  createVadMonitor,
  VAD_SILENCE_TIMEOUT_MS,
  type LevelReading,
  type VadMonitor,
} from "../utils/vadMonitor";

interface UseVoiceRecordingOptions {
  onAudioChunk?: (chunk: AudioChunk) => void;
  onRecordingComplete?: (audioData: Float32Array, sampleRate: number) => void;
  /** Called instead of onRecordingComplete when the capture held no signal. */
  onSilentCapture?: (reason: SilentCaptureReason) => void;
  onError?: (error: Error) => void;
  maxDuration?: number; // in milliseconds
  chunkSize?: number; // in samples
  vadThreshold?: number; // 0-1, lower = more sensitive
}

export function useVoiceRecording({
  onAudioChunk,
  onRecordingComplete,
  onSilentCapture,
  onError,
  maxDuration = 300000, // 5 minutes default
  chunkSize = 4096,
  vadThreshold = 0.02,
}: UseVoiceRecordingOptions = {}) {
  const [recordingState, setRecordingState] = useState<RecordingState>({
    isRecording: false,
    isPaused: false,
    duration: 0,
    audioLevel: 0,
  });

  const [isSupported, setIsSupported] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioDataRef = useRef<Float32Array[]>([]);
  const recordedBlobsRef = useRef<Blob[]>([]);
  const startTimeRef = useRef<number>(0);
  const timeDomainDataRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(new ArrayBuffer(0)),
  );
  const isRecordingRef = useRef(false);
  const lastAudioLevelUpdateRef = useRef(0);
  const durationIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const vadMonitorRef = useRef<VadMonitor | null>(null);
  const spokeRef = useRef(false);
  const vadThresholdRef = useRef(vadThreshold);
  const trackMutedRef = useRef(false);
  const stopRecordingRef = useRef<() => void>(() => {});

  // Keep refs in sync
  vadThresholdRef.current = vadThreshold;

  // Check browser support
  useEffect(() => {
    const checkSupport = () => {
      const hasMediaRecorder = typeof MediaRecorder !== "undefined";
      const hasGetUserMedia = !!(
        navigator.mediaDevices && navigator.mediaDevices.getUserMedia
      );
      const hasAudioContext =
        typeof AudioContext !== "undefined" ||
        typeof (window as any).webkitAudioContext !== "undefined";

      setIsSupported(hasMediaRecorder && hasGetUserMedia && hasAudioContext);
    };

    checkSupport();
  }, []);

  // One measurement per VAD frame. A context that is not running reports zeros,
  // so its readings are unknown (null) rather than silence.
  const readAudioLevel = useCallback((context: AudioContext): LevelReading => {
    if (context.state !== "running") return null;

    const analyser = analyserRef.current;
    if (!analyser) return null;

    let dataArray = timeDomainDataRef.current;
    if (dataArray.length !== analyser.frequencyBinCount) {
      dataArray = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      timeDomainDataRef.current = dataArray;
    }

    try {
      analyser.getByteTimeDomainData(dataArray);
    } catch {
      // A closed or detached analyser has no trustworthy measurement.
      return null;
    }

    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) {
      const value = (dataArray[i] - 128) / 128;
      sum += value * value;
    }
    return Math.sqrt(sum / dataArray.length);
  }, []);

  const handleAudioLevel = useCallback((rms: LevelReading) => {
    if (rms === null) return;

    if (rms >= vadThresholdRef.current) {
      spokeRef.current = true;
    }

    const now = Date.now();
    if (now - lastAudioLevelUpdateRef.current > 66) {
      lastAudioLevelUpdateRef.current = now;
      setRecordingState((prev) =>
        prev.audioLevel === rms ? prev : { ...prev, audioLevel: rms },
      );
    }
  }, []);

  // The trailing-silence timer only arms once speech has been detected: quiet
  // before the user starts talking restarts the monitor instead of stopping.
  const handleSilence = useCallback(() => {
    if (!spokeRef.current) {
      vadMonitorRef.current?.start();
      return;
    }
    stopRecordingRef.current();
  }, []);

  // Start recording
  const startRecording = useCallback(async () => {
    if (!isSupported) {
      const error = new Error(
        "Voice recording is not supported in this browser",
      );
      setError(error.message);
      onError?.(error);
      return;
    }

    try {
      performanceTracker.startTimer("voice-recording-setup");

      // Request microphone access with specific constraints
      console.log("Requesting microphone access...");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: { ideal: 16000 },
          channelCount: { ideal: 1 },
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: true,
        },
      });

      console.log("MediaStream obtained:", {
        active: stream.active,
        id: stream.id,
        tracks: stream.getAudioTracks().map((track) => ({
          kind: track.kind,
          label: track.label,
          enabled: track.enabled,
          readyState: track.readyState,
          muted: track.muted,
          settings: track.getSettings(),
        })),
      });

      // Check if tracks are actually active
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        throw new Error("No audio tracks found in media stream");
      }

      const firstTrack = audioTracks[0];
      if (firstTrack.readyState !== "live") {
        throw new Error(
          `Audio track is not live, state: ${firstTrack.readyState}`,
        );
      }

      trackMutedRef.current = firstTrack.muted;
      firstTrack.onmute = () => {
        trackMutedRef.current = true;
        console.warn("Microphone track was muted during recording");
      };
      firstTrack.onunmute = () => {
        trackMutedRef.current = false;
      };

      streamRef.current = stream;

      // Set up audio context for real-time analysis
      const AudioCtx = AudioContext || (window as any).webkitAudioContext;
      const audioContext = new AudioCtx();
      audioContextRef.current = audioContext;

      // A suspended context silences the analyser; resume it before measuring.
      if (audioContext.state === "suspended") {
        try {
          await audioContext.resume();
        } catch {
          // Measurements stay unknown (null) while the context is suspended.
        }
      }

      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;

      source.connect(analyser);
      analyserRef.current = analyser;

      // Set up MediaRecorder with fallback MIME types
      let mediaRecorder;

      if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) {
        mediaRecorder = new MediaRecorder(stream, {
          mimeType: "audio/webm;codecs=opus",
        });
      } else if (MediaRecorder.isTypeSupported("audio/webm")) {
        mediaRecorder = new MediaRecorder(stream, {
          mimeType: "audio/webm",
        });
      } else if (MediaRecorder.isTypeSupported("audio/mp4")) {
        mediaRecorder = new MediaRecorder(stream, {
          mimeType: "audio/mp4",
        });
      } else {
        // Use default - browser will choose
        mediaRecorder = new MediaRecorder(stream);
      }

      console.log("MediaRecorder created:", {
        mimeType: mediaRecorder.mimeType,
        state: mediaRecorder.state,
        supportedTypes: [
          {
            type: "audio/webm;codecs=opus",
            supported: MediaRecorder.isTypeSupported("audio/webm;codecs=opus"),
          },
          {
            type: "audio/webm",
            supported: MediaRecorder.isTypeSupported("audio/webm"),
          },
          {
            type: "audio/mp4",
            supported: MediaRecorder.isTypeSupported("audio/mp4"),
          },
        ],
      });

      mediaRecorderRef.current = mediaRecorder;
      audioDataRef.current = [];
      recordedBlobsRef.current = [];
      startTimeRef.current = Date.now();

      mediaRecorder.ondataavailable = (event) => {
        console.log("MediaRecorder ondataavailable:", {
          dataSize: event.data.size,
          dataType: event.data.type,
          timestamp: Date.now(),
          recordingState: mediaRecorder.state,
          timeStamp: event.timeStamp,
        });

        if (event.data.size > 0) {
          // Collect blobs instead of trying to decode them individually
          recordedBlobsRef.current.push(event.data);
          console.log("Audio chunk collected:", {
            size: event.data.size,
            type: event.data.type,
            totalChunks: recordedBlobsRef.current.length,
          });
        } else {
          console.warn(
            "MediaRecorder produced empty data chunk - this indicates no audio input",
          );
        }
      };

      mediaRecorder.onstart = () => {
        console.log("MediaRecorder onstart event fired");
      };

      mediaRecorder.onstop = async () => {
        console.log("MediaRecorder onstop event fired");

        // Snapshot the blobs before any cleanup can clear them
        const blobs = [...recordedBlobsRef.current];
        const ctx = audioContextRef.current;
        // Read mute state before the cleanup below stops and drops the stream.
        const capturedTrack = streamRef.current?.getAudioTracks()[0];
        const wasMuted =
          Boolean(capturedTrack?.muted) || trackMutedRef.current;

        // Now clean up resources (stream, refs, state) — safe because we
        // already captured blobs and audioContext above.
        vadMonitorRef.current?.stop();
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
        }
        if (durationIntervalRef.current) {
          clearInterval(durationIntervalRef.current);
          durationIntervalRef.current = null;
        }
        analyserRef.current = null;
        mediaRecorderRef.current = null;
        recordedBlobsRef.current = [];
        isRecordingRef.current = false;
        spokeRef.current = false;

        setRecordingState({
          isRecording: false,
          isPaused: false,
          duration: 0,
          audioLevel: 0,
        });

        try {
          console.log("Processing recorded audio, total chunks:", blobs.length);

          if (blobs.length === 0) {
            console.warn("No audio chunks recorded");
            onRecordingComplete?.(new Float32Array(0), 0);
            return;
          }

          // Combine all blobs into one
          const combinedBlob = new Blob(blobs, {
            type: blobs[0].type,
          });

          console.log("Combined blob size:", combinedBlob.size, "bytes");

          // Reject tiny blobs (WebM header only, no real audio content)
          if (combinedBlob.size < 1000) {
            console.warn("Audio blob too small, likely no audio captured");
            onRecordingComplete?.(new Float32Array(0), 0);
            return;
          }

          // Use a dedicated AudioContext for decoding instead of reusing the
          // recording ctx — a suspended-then-resumed context can produce
          // corrupted (near-silent) AudioBuffer data after decodeAudioData.
          const decodeCtx =
            new (AudioContext || (window as any).webkitAudioContext)();
          if (decodeCtx.state === "suspended") {
            await decodeCtx.resume();
          }

          // Decode the complete audio file
          const arrayBuffer = await combinedBlob.arrayBuffer();
          const audioBuffer = await decodeCtx.decodeAudioData(arrayBuffer);
          const channelData = audioBuffer.getChannelData(0);

          const hasSignal = channelData.some((sample) => Math.abs(sample) > 0.001);

          console.log("Decoded audio:", {
            sampleRate: audioBuffer.sampleRate,
            duration: audioBuffer.duration,
            length: channelData.length,
            hasAudio: hasSignal,
          });

          // Capture stays at its native rate (44.1/48 kHz): other features need
          // the original audio. Whisper's feature extractor never resamples, so
          // the STT path converts to 16 kHz before the worker — see
          // toWhisperSampleRate in utils/audioUtils.ts. Do not pass a source
          // sample rate to the pipeline; that option is ignored.
          const finalAudio = channelData;
          const finalSampleRate = audioBuffer.sampleRate;

          // Aggregate diagnostics only: never log raw microphone samples.
          let rawMax = 0;
          let rawNonZero = 0;
          for (let i = 0; i < finalAudio.length; i++) {
            const v = Math.abs(finalAudio[i]);
            if (v > rawMax) rawMax = v;
            if (v > 0.00001) rawNonZero++;
          }
          console.log("Audio processing debug:", {
            originalSampleRate: audioBuffer.sampleRate,
            finalSampleRate,
            duration: audioBuffer.duration,
            originalSamples: channelData.length,
            resampledSamples: finalAudio.length,
            rawMax,
            rawNonZero,
          });

          if (!hasSignal) {
            // Nothing above the noise floor: the track was muted, or the device
            // delivered silence. Sending this to Whisper only produces an empty
            // transcript, so report the capture problem instead of blaming STT.
            const reason: SilentCaptureReason = wasMuted ? "muted" : "silent";
            console.warn("Recording captured no signal:", {
              reason,
              rawMax,
              duration: audioBuffer.duration,
            });
            onSilentCapture?.(reason);
          } else {
            onRecordingComplete?.(finalAudio, finalSampleRate);

            // Final chunk marker
            const finalChunk: AudioChunk = {
              data: new Float32Array(0),
              timestamp: Date.now(),
              isLast: true,
            };
            onAudioChunk?.(finalChunk);
          }

          // Close the decode context if we created a new one
          if (decodeCtx !== ctx) {
            try {
              decodeCtx.close();
            } catch {
              // Audio context may already be closed
            }
          }
        } catch (error) {
          console.error("Error processing final audio:", error);
          // Fallback to empty audio if processing fails
          onRecordingComplete?.(new Float32Array(0), 0);
        } finally {
          // Close the original audioContext if still open
          if (ctx && ctx.state !== "closed") {
            try {
              ctx.close();
            } catch {
              // Audio context may already be closed
            }
          }
          audioContextRef.current = null;
        }
      };

      // The VAD monitor owns the frame loop; it starts once recording is
      // actually active, and reports unknown readings for a suspended context.
      vadMonitorRef.current?.stop();
      spokeRef.current = false;
      vadMonitorRef.current = createVadMonitor({
        readLevel: () => readAudioLevel(audioContext),
        onLevel: handleAudioLevel,
        onSilence: handleSilence,
        threshold: () => vadThresholdRef.current,
        silenceTimeoutMs: VAD_SILENCE_TIMEOUT_MS,
      });

      // Start recording — no timeslice so ondataavailable fires once with a
      // complete valid WebM file that decodeAudioData can handle. Timesliced
      // chunks produce concatenation artifacts that cause EncodingError.
      console.log("Starting MediaRecorder (no timeslice)");
      mediaRecorder.start();

      // Wait a moment for the recorder to start
      await new Promise((resolve) => setTimeout(resolve, 100));

      console.log("MediaRecorder started:", {
        state: mediaRecorder.state,
        mimeType: mediaRecorder.mimeType,
        stream: stream.active,
        streamId: stream.id,
        tracks: stream.getTracks().map((track) => ({
          kind: track.kind,
          enabled: track.enabled,
          readyState: track.readyState,
          muted: track.muted,
        })),
      });

      if (mediaRecorder.state !== "recording") {
        throw new Error(
          `MediaRecorder failed to start. State: ${mediaRecorder.state}`,
        );
      }

      setRecordingState({
        isRecording: true,
        isPaused: false,
        duration: 0,
        audioLevel: 0,
      });

      setError(null);

      // Mark active and arm the loop in the same tick: state commits
      // asynchronously, so waiting for the effect lost the start race.
      isRecordingRef.current = true;
      vadMonitorRef.current?.start();

      // Start duration timer
      durationIntervalRef.current = setInterval(() => {
        const elapsed = Date.now() - startTimeRef.current;
        setRecordingState((prev) => ({ ...prev, duration: elapsed }));

        // Auto-stop at max duration
        if (elapsed >= maxDuration) {
          if (
            mediaRecorderRef.current &&
            mediaRecorderRef.current.state === "recording"
          ) {
            mediaRecorderRef.current.stop();
          }
        }
      }, 100);

      performanceTracker.endTimer("voice-recording-setup");
    } catch (error) {
      const err = error as Error;
      vadMonitorRef.current?.stop();
      vadMonitorRef.current = null;
      isRecordingRef.current = false;
      mediaRecorderRef.current = null;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (audioContextRef.current) {
        try {
          audioContextRef.current.close();
        } catch {
          // Audio context may already be closed
        }
        audioContextRef.current = null;
      }
      setError(err.message);
      onError?.(err);
      console.error("Error starting recording:", error);
    }
  }, [
    isSupported,
    maxDuration,
    onAudioChunk,
    onRecordingComplete,
    onError,
    readAudioLevel,
    handleAudioLevel,
    handleSilence,
  ]);

  // Stop recording — only signals MediaRecorder to stop and cancels timers.
  // All resource cleanup (stream, blobs, audioContext) happens in the onstop handler
  // to avoid a race condition where blobs are cleared before they can be processed.
  const stopRecording = useCallback(() => {
    vadMonitorRef.current?.stop();

    const mediaRecorder = mediaRecorderRef.current;
    if (!mediaRecorder || mediaRecorder.state === "inactive") return;

    mediaRecorder.stop();

    // Do NOT clear blobs, stream, or audioContext: the onstop handler needs
    // them to process and decode the audio.
    if (durationIntervalRef.current) {
      clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }
  }, []);

  // Keep stopRecordingRef in sync for VAD
  useEffect(() => {
    stopRecordingRef.current = stopRecording;
  }, [stopRecording]);

  // Keep isRecordingRef in sync
  useEffect(() => {
    isRecordingRef.current = recordingState.isRecording;
  }, [recordingState.isRecording]);

  // Drive the loop from committed state, so it also restarts after a resume.
  useEffect(() => {
    if (recordingState.isRecording && !recordingState.isPaused) {
      vadMonitorRef.current?.start();
    } else {
      vadMonitorRef.current?.stop();
    }
  }, [recordingState.isRecording, recordingState.isPaused]);

  // Pause recording
  const pauseRecording = useCallback(() => {
    if (
      mediaRecorderRef.current &&
      recordingState.isRecording &&
      !recordingState.isPaused
    ) {
      vadMonitorRef.current?.stop();
      mediaRecorderRef.current.pause();
      setRecordingState((prev) => ({ ...prev, isPaused: true }));
    }
  }, [recordingState.isRecording, recordingState.isPaused]);

  // Resume recording
  const resumeRecording = useCallback(() => {
    const mediaRecorder = mediaRecorderRef.current;
    if (!mediaRecorder || !recordingState.isRecording || !recordingState.isPaused) {
      return;
    }

    mediaRecorder.resume();

    const audioContext = audioContextRef.current;
    if (audioContext && audioContext.state === "suspended") {
      void audioContext
        .resume()
        .then(() => {
          if (isRecordingRef.current) {
            vadMonitorRef.current?.start();
          }
        })
        .catch(() => {
          // Measurements stay unknown until the context resumes.
        });
    }

    setRecordingState((prev) => ({ ...prev, isPaused: false }));
  }, [recordingState.isRecording, recordingState.isPaused]);

  // Get current audio config
  const getAudioConfiguration = useCallback((): AudioConfig | null => {
    if (!streamRef.current) return null;
    return getAudioConfig(streamRef.current);
  }, []);

  // Format duration for display
  const formatDuration = useCallback((duration: number): string => {
    const seconds = Math.floor(duration / 1000);
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
  }, []);

  // Cleanup on unmount only — use refs directly to avoid re-running on every
  // stopRecording reference change (which was killing the stream mid-recording)
  useEffect(() => {
    return () => {
      vadMonitorRef.current?.stop();
      vadMonitorRef.current = null;

      // Direct ref-based cleanup for unmount
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state === "recording"
      ) {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // MediaRecorder may already be inactive
        }
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (audioContextRef.current) {
        try {
          audioContextRef.current.close();
        } catch {
          // AudioContext may already be closed
        }
      }
      if (durationIntervalRef.current) {
        clearInterval(durationIntervalRef.current);
      }
    };
  }, []);

  return {
    // State
    recordingState,
    isSupported,
    error,

    // Actions
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,

    // Utilities
    getAudioConfiguration,
    formatDuration,
    timeDomainDataRef,
  };
}
