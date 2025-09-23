// Premium Settings Panel for Ultimate User Control
import React, { useState } from "react";
import {
  Settings,
  Volume2,
  Mic,
  Eye,
  Accessibility,
  Zap,
  Palette,
  Keyboard,
  VolumeX,
  RefreshCw,
  Save,
  RotateCcw,
} from "lucide-react";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import { audioFeedback } from "@/utils/audioFeedback";

interface SettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function SettingsPanel({ isOpen, onClose }: SettingsPanelProps) {
  const { preferences, updatePreference, resetPreferences } =
    useUserPreferences();
  const [activeTab, setActiveTab] = useState("audio");
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const tabs = [
    { id: "audio", label: "Audio", icon: Volume2 },
    { id: "visual", label: "Visual", icon: Eye },
    { id: "accessibility", label: "Accessibility", icon: Accessibility },
    { id: "behavior", label: "Behavior", icon: Zap },
    { id: "advanced", label: "Advanced", icon: Settings },
  ];

  const handlePreferenceChange = async <K extends keyof typeof preferences>(
    key: K,
    value: (typeof preferences)[K]
  ) => {
    updatePreference(key, value);
    setHasUnsavedChanges(true);

    // Provide audio feedback for settings changes
    if (preferences.audioFeedbackEnabled && key !== "audioFeedbackEnabled") {
      await audioFeedback.playNotification();
    }
  };

  const testAudioFeedback = async () => {
    await audioFeedback.playSuccess();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg max-w-4xl w-full max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center space-x-3">
            <Settings className="w-6 h-6 text-blue-500" />
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white">
              Voice Assistant Settings
            </h2>
          </div>
          <div className="flex items-center space-x-2">
            {hasUnsavedChanges && (
              <span className="text-sm text-amber-600 dark:text-amber-400">
                Unsaved changes
              </span>
            )}
            <button
              onClick={onClose}
              className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
            >
              ×
            </button>
          </div>
        </div>

        <div className="flex">
          {/* Sidebar */}
          <div className="w-48 bg-gray-50 dark:bg-gray-900 p-4">
            <nav className="space-y-2">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`w-full flex items-center space-x-3 px-3 py-2 rounded-lg text-left transition-colors ${
                      activeTab === tab.id
                        ? "bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300"
                        : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="text-sm font-medium">{tab.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Content */}
          <div className="flex-1 p-6 overflow-y-auto max-h-[calc(90vh-120px)]">
            {/* Audio Settings */}
            {activeTab === "audio" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-4">
                    Audio Settings
                  </h3>

                  {/* Audio Feedback */}
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Audio Feedback
                      </label>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Play sounds for recording start/stop and notifications
                      </p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() =>
                          handlePreferenceChange(
                            "audioFeedbackEnabled",
                            !preferences.audioFeedbackEnabled
                          )
                        }
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                          preferences.audioFeedbackEnabled
                            ? "bg-blue-500"
                            : "bg-gray-300"
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            preferences.audioFeedbackEnabled
                              ? "translate-x-6"
                              : "translate-x-1"
                          }`}
                        />
                      </button>
                      {preferences.audioFeedbackEnabled && (
                        <button
                          onClick={testAudioFeedback}
                          className="text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded hover:bg-blue-200 transition-colors"
                        >
                          Test
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Voice Volume */}
                  <div className="py-3">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Voice Output Volume
                      </label>
                      <span className="text-sm text-gray-500">
                        {Math.round(preferences.voiceVolume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.1"
                      value={preferences.voiceVolume}
                      onChange={(e) =>
                        handlePreferenceChange(
                          "voiceVolume",
                          parseFloat(e.target.value)
                        )
                      }
                      className="w-full"
                    />
                  </div>

                  {/* Microphone Sensitivity */}
                  <div className="py-3">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Microphone Sensitivity
                      </label>
                      <span className="text-sm text-gray-500">
                        {Math.round(preferences.microphoneSensitivity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.1"
                      value={preferences.microphoneSensitivity}
                      onChange={(e) =>
                        handlePreferenceChange(
                          "microphoneSensitivity",
                          parseFloat(e.target.value)
                        )
                      }
                      className="w-full"
                    />
                  </div>

                  {/* Audio Enhancement Options */}
                  <div className="space-y-3">
                    <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                      Audio Enhancement
                    </h4>

                    {[
                      {
                        key: "noiseReduction",
                        label: "Noise Reduction",
                        desc: "Reduces background noise",
                      },
                      {
                        key: "autoGainControl",
                        label: "Auto Gain Control",
                        desc: "Automatically adjusts volume",
                      },
                      {
                        key: "echoCancellation",
                        label: "Echo Cancellation",
                        desc: "Removes audio feedback",
                      },
                    ].map((option) => (
                      <div
                        key={option.key}
                        className="flex items-center justify-between py-2"
                      >
                        <div>
                          <label className="text-sm text-gray-700 dark:text-gray-300">
                            {option.label}
                          </label>
                          <p className="text-xs text-gray-500 dark:text-gray-400">
                            {option.desc}
                          </p>
                        </div>
                        <button
                          onClick={() =>
                            handlePreferenceChange(
                              option.key as any,
                              !preferences[
                                option.key as keyof typeof preferences
                              ]
                            )
                          }
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            preferences[option.key as keyof typeof preferences]
                              ? "bg-blue-500"
                              : "bg-gray-300"
                          }`}
                        >
                          <span
                            className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                              preferences[
                                option.key as keyof typeof preferences
                              ]
                                ? "translate-x-5"
                                : "translate-x-1"
                            }`}
                          />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Visual Settings */}
            {activeTab === "visual" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-4">
                    Visual Settings
                  </h3>

                  {/* Font Size */}
                  <div className="py-3">
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3 block">
                      Font Size
                    </label>
                    <div className="grid grid-cols-3 gap-3">
                      {[
                        { value: "small", label: "Small" },
                        { value: "medium", label: "Medium" },
                        { value: "large", label: "Large" },
                      ].map((size) => (
                        <button
                          key={size.value}
                          onClick={() =>
                            handlePreferenceChange(
                              "fontSize",
                              size.value as any
                            )
                          }
                          className={`p-3 rounded-lg border-2 transition-colors ${
                            preferences.fontSize === size.value
                              ? "border-blue-500 bg-blue-50 text-blue-700"
                              : "border-gray-200 hover:border-gray-300"
                          }`}
                        >
                          <span
                            className={`font-medium ${
                              size.value === "small"
                                ? "text-sm"
                                : size.value === "large"
                                ? "text-lg"
                                : "text-base"
                            }`}
                          >
                            {size.label}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Visual Accessibility */}
                  <div className="space-y-3">
                    <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                      Visual Accessibility
                    </h4>

                    {[
                      {
                        key: "highContrast",
                        label: "High Contrast",
                        desc: "Increases color contrast for better visibility",
                      },
                      {
                        key: "reducedMotion",
                        label: "Reduced Motion",
                        desc: "Minimizes animations and transitions",
                      },
                    ].map((option) => (
                      <div
                        key={option.key}
                        className="flex items-center justify-between py-2"
                      >
                        <div>
                          <label className="text-sm text-gray-700 dark:text-gray-300">
                            {option.label}
                          </label>
                          <p className="text-xs text-gray-500 dark:text-gray-400">
                            {option.desc}
                          </p>
                        </div>
                        <button
                          onClick={() =>
                            handlePreferenceChange(
                              option.key as any,
                              !preferences[
                                option.key as keyof typeof preferences
                              ]
                            )
                          }
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            preferences[option.key as keyof typeof preferences]
                              ? "bg-blue-500"
                              : "bg-gray-300"
                          }`}
                        >
                          <span
                            className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                              preferences[
                                option.key as keyof typeof preferences
                              ]
                                ? "translate-x-5"
                                : "translate-x-1"
                            }`}
                          />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Add other tabs content here */}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-6 border-t border-gray-200 dark:border-gray-700">
          <button
            onClick={resetPreferences}
            className="flex items-center space-x-2 px-4 py-2 text-gray-600 hover:text-gray-800 transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reset to Defaults</span>
          </button>

          <div className="flex items-center space-x-3">
            <button
              onClick={onClose}
              className="px-4 py-2 text-gray-600 hover:text-gray-800 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={() => {
                setHasUnsavedChanges(false);
                onClose();
              }}
              className="flex items-center space-x-2 px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors"
            >
              <Save className="w-4 h-4" />
              <span>Save & Close</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
