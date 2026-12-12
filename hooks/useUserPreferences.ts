// Advanced User Preferences & Settings Manager
import { useState, useEffect, useCallback, useRef } from "react";

export interface UserPreferences {
  // Audio Settings
  audioFeedbackEnabled: boolean;
  voiceVolume: number;
  microphoneSensitivity: number;
  noiseReduction: boolean;
  autoGainControl: boolean;
  echoCancellation: boolean;

  // UI Settings
  reducedMotion: boolean;
  highContrast: boolean;
  fontSize: "small" | "medium" | "large";
  vadThreshold: number;

  // Behavior Settings
  autoStartRecording: boolean;
  continuousListening: boolean;
  confirmations: boolean;
  smartRetry: boolean;

  // Accessibility
  screenReaderSupport: boolean;
  keyboardNavigation: boolean;
  voiceCommands: boolean;

  // Advanced
  preferredLanguage: string;
  apiTimeout: number;
  maxRecordingDuration: number;
  offlineMode: boolean;
  webSpeechFallbackEnabled: boolean;
}

export const defaultPreferences: UserPreferences = {
  // Audio Settings
  audioFeedbackEnabled: true,
  voiceVolume: 0.8,
  microphoneSensitivity: 0.5,
  noiseReduction: true,
  autoGainControl: true,
  echoCancellation: true,

  // UI Settings
  reducedMotion: false,
  highContrast: false,
  fontSize: "medium",
  vadThreshold: 0.02,

  // Behavior Settings
  autoStartRecording: false,
  continuousListening: false,
  confirmations: true,
  smartRetry: true,

  // Accessibility
  screenReaderSupport: false,
  keyboardNavigation: true,
  voiceCommands: false,

  // Advanced
  preferredLanguage: "en-US",
  apiTimeout: 10000,
  maxRecordingDuration: 300000,
  offlineMode: false,
  webSpeechFallbackEnabled: false,
};

export function useUserPreferences() {
  const [preferences, setPreferences] =
    useState<UserPreferences>(defaultPreferences);
  const [isLoading, setIsLoading] = useState(true);

  // Load preferences from localStorage
  useEffect(() => {
    try {
      const stored = localStorage.getItem("voice-assistant-preferences");
      if (stored) {
        const parsed = JSON.parse(stored);
        setPreferences({ ...defaultPreferences, ...parsed });
      }
    } catch (error) {
      console.warn("Failed to load preferences:", error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Save preferences to localStorage
  const savePreferences = useCallback(
    (newPreferences: Partial<UserPreferences>) => {
      setPreferences((prev) => {
        const updated = { ...prev, ...newPreferences };
        try {
          localStorage.setItem(
            "voice-assistant-preferences",
            JSON.stringify(updated)
          );
        } catch (error) {
          console.warn("Failed to save preferences:", error);
        }
        return updated;
      });
    },
    []
  );

  // Update individual preference
  const updatePreference = useCallback(
    <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
      savePreferences({ [key]: value });
    },
    [savePreferences]
  );

  // Reset to defaults
  const resetPreferences = useCallback(() => {
    setPreferences(defaultPreferences);
    try {
      localStorage.removeItem("voice-assistant-preferences");
    } catch (error) {
      console.warn("Failed to reset preferences:", error);
    }
  }, []);

  const systemPrefsAppliedRef = useRef(false);

  // Apply system preferences detection (once)
  useEffect(() => {
    if (typeof window === "undefined" || systemPrefsAppliedRef.current) return;

    // Detect reduced motion preference
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handleMotionChange = () => {
      if (motionQuery.matches && !preferences.reducedMotion) {
        updatePreference("reducedMotion", true);
      }
    };

    // Detect high contrast preference
    const contrastQuery = window.matchMedia("(prefers-contrast: high)");
    const handleContrastChange = () => {
      if (contrastQuery.matches && !preferences.highContrast) {
        updatePreference("highContrast", true);
      }
    };

    motionQuery.addEventListener("change", handleMotionChange);
    contrastQuery.addEventListener("change", handleContrastChange);

    // Initial application
    handleMotionChange();
    handleContrastChange();
    systemPrefsAppliedRef.current = true;

    return () => {
      motionQuery.removeEventListener("change", handleMotionChange);
      contrastQuery.removeEventListener("change", handleContrastChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    preferences,
    updatePreference,
    savePreferences,
    resetPreferences,
    isLoading,
  };
}
