import { useState, useRef, useCallback, useEffect } from "react";
import { RecordingState, AudioConfig, AudioChunk } from "@/types";
import {
  getAudioConfig,
  calculateAudioLevel,
  applyNoiseReduction,
} from "@/utils/audioUtils";
import { performanceTracker } from "@/utils/performanceTracker";

interface UseVoiceRecordingOptions {
  onAudioChunk?: (chunk: AudioChunk) => void;
  onRecordingComplete?: (audioData: Float32Array) => void;
  onError?: (error: Error) => void;
  maxDuration?: number; // in milliseconds
  chunkSize?: number; // in samples
}

export function useVoiceRecording({
  onAudioChunk,
  onRecordingComplete,
  onError,
  maxDuration = 300000, // 5 minutes default
  chunkSize = 4096,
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
  const animationFrameRef = useRef<number>(0);
  const durationIntervalRef = useRef<NodeJS.Timeout | null>(null);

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

  // Update audio level visualization
  const updateAudioLevel = useCallback(() => {
    if (!analyserRef.current || !recordingState.isRecording) return;

    const dataArray = new Uint8Array(analyserRef.current.frequencyBinCount);
    analyserRef.current.getByteFrequencyData(dataArray);

    const average =
      dataArray.reduce((sum, value) => sum + value, 0) / dataArray.length;
    const level = average / 255;

    setRecordingState((prev) => ({ ...prev, audioLevel: level }));

    if (recordingState.isRecording) {
      animationFrameRef.current = requestAnimationFrame(updateAudioLevel);
    }
  }, [recordingState.isRecording]);

  // Start recording
  const startRecording = useCallback(async () => {
    if (!isSupported) {
      const error = new Error(
        "Voice recording is not supported in this browser"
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
          noiseSuppression: true,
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
          `Audio track is not live, state: ${firstTrack.readyState}`
        );
      }

      streamRef.current = stream;

      // Set up audio context for real-time analysis
      const AudioCtx = AudioContext || (window as any).webkitAudioContext;
      const audioContext = new AudioCtx();
      audioContextRef.current = audioContext;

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
            "MediaRecorder produced empty data chunk - this indicates no audio input"
          );
        }
      };

      mediaRecorder.onstart = () => {
        console.log("MediaRecorder onstart event fired");
      };

      mediaRecorder.onstop = async () => {
        console.log("MediaRecorder onstop event fired");
        try {
          console.log(
            "Processing recorded audio, total chunks:",
            recordedBlobsRef.current.length
          );

          if (recordedBlobsRef.current.length === 0) {
            console.warn("No audio chunks recorded - possible causes:");
            console.warn("1. Microphone permission denied");
            console.warn("2. No audio input detected");
            console.warn("3. MediaRecorder configuration issue");
            console.warn("4. Browser compatibility issue");
            onRecordingComplete?.(new Float32Array(0));
            return;
          }

          // Combine all blobs into one
          const combinedBlob = new Blob(recordedBlobsRef.current, {
            type: recordedBlobsRef.current[0].type,
          });

          console.log("Combined blob size:", combinedBlob.size, "bytes");

          // Decode the complete audio file
          const arrayBuffer = await combinedBlob.arrayBuffer();
          const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
          const channelData = audioBuffer.getChannelData(0);

          console.log("Decoded audio:", {
            sampleRate: audioBuffer.sampleRate,
            duration: audioBuffer.duration,
            length: channelData.length,
            hasAudio: channelData.some((sample) => Math.abs(sample) > 0.001),
          });

          // Apply gentle noise reduction with much lower threshold for browser audio
          const cleanedData = applyNoiseReduction(channelData, 0.0001);

          // Debug: Check audio data before and after processing
          const rawMax = Math.max(...Array.from(channelData).map(Math.abs));
          const cleanedMax = Math.max(...Array.from(cleanedData).map(Math.abs));
          console.log("Audio processing debug:", {
            rawSamples: Array.from(channelData.slice(0, 5)),
            rawMax,
            rawNonZero: Array.from(channelData).filter(
              (s) => Math.abs(s) > 0.00001
            ).length,
            cleanedMax,
            cleanedNonZero: Array.from(cleanedData).filter(
              (s) => Math.abs(s) > 0.00001
            ).length,
          });

          onRecordingComplete?.(cleanedData);

          // Final chunk marker
          const finalChunk: AudioChunk = {
            data: new Float32Array(0),
            timestamp: Date.now(),
            isLast: true,
          };
          onAudioChunk?.(finalChunk);
        } catch (error) {
          console.error("Error processing final audio:", error);
          // Fallback to empty audio if processing fails
          onRecordingComplete?.(new Float32Array(0));
        }
      };

      // Start recording
      console.log("Starting MediaRecorder with timeslice: 100ms");
      mediaRecorder.start(100); // Collect data every 100ms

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
          `MediaRecorder failed to start. State: ${mediaRecorder.state}`
        );
      }

      setRecordingState({
        isRecording: true,
        isPaused: false,
        duration: 0,
        audioLevel: 0,
      });

      setError(null);
      updateAudioLevel();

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
    updateAudioLevel,
  ]);

  // Stop recording
  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && recordingState.isRecording) {
      mediaRecorderRef.current.stop();
    }

    // Clean up
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (audioContextRef.current) {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }

    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }

    if (durationIntervalRef.current) {
      clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }

    setRecordingState({
      isRecording: false,
      isPaused: false,
      duration: 0,
      audioLevel: 0,
    });

    analyserRef.current = null;
    mediaRecorderRef.current = null;
    recordedBlobsRef.current = [];
  }, [recordingState.isRecording]);

  // Pause recording
  const pauseRecording = useCallback(() => {
    if (
      mediaRecorderRef.current &&
      recordingState.isRecording &&
      !recordingState.isPaused
    ) {
      mediaRecorderRef.current.pause();
      setRecordingState((prev) => ({ ...prev, isPaused: true }));
    }
  }, [recordingState.isRecording, recordingState.isPaused]);

  // Resume recording
  const resumeRecording = useCallback(() => {
    if (
      mediaRecorderRef.current &&
      recordingState.isRecording &&
      recordingState.isPaused
    ) {
      mediaRecorderRef.current.resume();
      setRecordingState((prev) => ({ ...prev, isPaused: false }));
      updateAudioLevel();
    }
  }, [recordingState.isRecording, recordingState.isPaused, updateAudioLevel]);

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

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopRecording();
    };
  }, [stopRecording]);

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
  };
}
