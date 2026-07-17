// Real-time speech recognition component using Web Speech API
import React, { useState, useCallback, useRef, useEffect } from "react";
import { Mic, MicOff, Square } from "lucide-react";

interface RealTimeSpeechRecognitionProps {
  onTranscription?: (text: string) => void;
  onError?: (error: Error) => void;
  isProcessing?: boolean;
  disabled?: boolean;
  className?: string;
}

export default function RealTimeSpeechRecognition({
  onTranscription,
  onError,
  isProcessing = false,
  disabled = false,
  className = "",
}: RealTimeSpeechRecognitionProps) {
  const [isListening, setIsListening] = useState(false);
  const [isSupported, setIsSupported] = useState(false);
  const [currentTranscript, setCurrentTranscript] = useState("");
  const [hasNetworkError, setHasNetworkError] = useState(false);

  const recognitionRef = useRef<any>(null);

  // Initialize speech recognition
  useEffect(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (SpeechRecognition) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsSupported(true);

      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = "en-US";
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        console.log("Speech recognition started");
        setIsListening(true);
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
          console.log("Final transcript:", finalTranscript);
          onTranscription?.(finalTranscript);
        }
      };

      recognition.onerror = (event: any) => {
        console.error("Speech recognition error:", event.error);
        setIsListening(false);

        let errorMessage = "Speech recognition error";
        switch (event.error) {
          case "network":
            setHasNetworkError(true);
            errorMessage =
              "Network error - speech recognition requires internet connection. Please check your connection or try the recording mode instead.";
            break;
          case "not-allowed":
            errorMessage =
              "Microphone access denied - please allow microphone permissions and refresh the page";
            break;
          case "no-speech":
            errorMessage =
              "No speech detected - please try speaking louder or closer to your microphone";
            break;
          case "audio-capture":
            errorMessage =
              "Audio capture error - check your microphone connection and permissions";
            break;
          case "service-not-allowed":
            errorMessage =
              "Speech service not allowed - try using HTTPS or a supported browser";
            break;
          default:
            errorMessage = `Speech recognition error: ${event.error}`;
        }

        // Only call onError if it's not a network error (since that's expected sometimes)
        if (event.error !== "network") {
          onError?.(new Error(errorMessage));
        } else {
          console.warn(
            "Network error detected - this is normal if offline or on slow connection"
          );
        }
      };

      recognition.onend = () => {
        console.log("Speech recognition ended");
        setIsListening(false);
      };

      recognitionRef.current = recognition;
    } else {
      setIsSupported(false);
      console.warn("Speech recognition not supported");
    }

    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
    };
  }, [onTranscription, onError]);

  const startListening = useCallback(() => {
    if (!recognitionRef.current || isListening) return;

    try {
      recognitionRef.current.start();
    } catch (error) {
      console.error("Failed to start speech recognition:", error);
      onError?.(new Error("Failed to start speech recognition"));
    }
  }, [isListening, onError]);

  const stopListening = useCallback(() => {
    if (!recognitionRef.current || !isListening) return;

    try {
      recognitionRef.current.stop();
    } catch (error) {
      console.error("Failed to stop speech recognition:", error);
    }
  }, [isListening]);

  const handleToggle = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  if (!isSupported) {
    return (
      <div className={`p-3 sm:p-4 text-center text-gray-400 ${className}`}>
        <div className="space-y-2">
          <p className="font-medium text-sm sm:text-base text-gray-300">
            Speech recognition is not supported in this browser.
          </p>
          <p className="text-xs sm:text-sm">
            Try using Chrome, Edge, or Safari.
          </p>
          <p className="text-xs sm:text-sm text-neon-blue">
            Switch to "Recording Mode" instead!
          </p>
        </div>
      </div>
    );
  }

  if (hasNetworkError) {
    return (
      <div
        className={`p-3 sm:p-4 text-center text-neon-orange bg-neon-orange/10 border border-neon-orange/30 rounded-lg ${className}`}
      >
        <div className="space-y-2 sm:space-y-3">
          <p className="font-medium text-sm sm:text-base">Network Error</p>
          <p className="text-xs sm:text-sm text-gray-300">
            Real-time speech recognition requires an internet connection.
          </p>
          <p className="text-xs sm:text-sm font-medium text-neon-blue">
            Try switching to "Recording Mode" for offline speech processing!
          </p>
          <button
            onClick={() => setHasNetworkError(false)}
            className="mt-2 px-3 py-1.5 text-xs sm:text-sm bg-neon-blue text-black rounded hover:bg-neon-blue/80 transition-colors duration-200 touch-manipulation"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col items-center space-y-3 sm:space-y-4 ${className}`}
    >
      {/* Recording Button */}
      <button
        onClick={handleToggle}
        disabled={disabled || isProcessing}
        className={`
          relative w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center
          transition-all duration-200 transform hover:scale-105
          focus:outline-none focus:ring-4 focus:ring-neon-blue/50
          disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none
          touch-manipulation
          ${
            isListening
              ? "bg-red-500 hover:bg-red-600 text-white animate-pulse"
              : "bg-neon-blue hover:bg-neon-blue/80 text-black"
          }
        `}
        title={isListening ? "Stop recording" : "Start recording"}
      >
        {isListening ? (
          <Square className="w-6 h-6 sm:w-8 sm:h-8" />
        ) : (
          <Mic className="w-6 h-6 sm:w-8 sm:h-8" />
        )}

        {/* Recording indicator */}
        {isListening && (
          <div className="absolute -top-1 -right-1 w-3 h-3 sm:w-4 sm:h-4 bg-red-400 rounded-full animate-ping" />
        )}
      </button>

      {/* Status Text */}
      <div className="text-center px-4">
        {isListening && (
          <div className="space-y-1 sm:space-y-2">
            <p className="text-sm sm:text-base text-neon-green font-medium">
              Listening... speak now
            </p>
            <p className="text-xs sm:text-sm text-gray-400">
              Speak clearly into your microphone
            </p>
          </div>
        )}

        {currentTranscript && (
          <div className="p-3 bg-neon-blue/10 border border-neon-blue/30 rounded-lg max-w-md mx-auto">
            <p className="text-xs sm:text-sm text-neon-blue font-medium">
              Transcript:
            </p>
            <p className="text-xs sm:text-sm text-gray-300 mt-1 break-words">
              "{currentTranscript}"
            </p>
          </div>
        )}

        {!isListening && !currentTranscript && (
          <div className="space-y-1 sm:space-y-2">
            <p className="text-xs sm:text-sm text-gray-400">
              Click the microphone to start speaking
            </p>
            <p className="text-xs text-gray-500">
              Real-time speech recognition - Internet required
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
