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
import { useLocalLLM } from "@/hooks/useLocalLLM";
import { WorkerStatus } from "@/types";

interface SettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  sttDownloadProgress?: number;
  workerStatus?: WorkerStatus;
}

export default function SettingsPanel({ isOpen, onClose, sttDownloadProgress = 0, workerStatus }: SettingsPanelProps) {
  const { preferences, updatePreference, resetPreferences } =
    useUserPreferences();
  const llm = useLocalLLM();
  const [activeTab, setActiveTab] = useState("audio");
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const tabs = [
    { id: "audio", label: "Audio", icon: Volume2 },
    { id: "visual", label: "Visual", icon: Eye },
    { id: "models", label: "Models", icon: RefreshCw },
    { id: "accessibility", label: "Accessibility", icon: Accessibility },
    { id: "behavior", label: "Behavior", icon: Zap },
    { id: "advanced", label: "Advanced", icon: Settings },
  ];

  const handlePreferenceChange = async <K extends keyof typeof preferences>(
    key: K,
    value: (typeof preferences)[K],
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
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-dark-800/95 backdrop-blur-xl border border-dark-600/50 rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden shadow-2xl shadow-neon-blue/10">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-dark-600/50">
          <div className="flex items-center space-x-3">
            <Settings className="w-6 h-6 text-neon-blue" />
            <h2 className="text-xl font-semibold text-white">
              Voice Assistant Settings
            </h2>
          </div>
          <div className="flex items-center space-x-2">
            {hasUnsavedChanges && (
              <span className="text-sm text-amber-400">Unsaved changes</span>
            )}
            <button
              onClick={onClose}
              className="p-2 hover:bg-dark-600/50 rounded-lg transition-colors text-gray-400 hover:text-white"
            >
              ×
            </button>
          </div>
        </div>

        <div className="flex">
          {/* Sidebar */}
          <div className="w-48 bg-dark-900/50 border-r border-dark-600/50 p-4">
            <nav className="space-y-2">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`w-full flex items-center space-x-3 px-3 py-2 rounded-lg text-left transition-colors ${
                      activeTab === tab.id
                        ? "bg-neon-blue/10 text-neon-blue border border-neon-blue/30"
                        : "text-gray-400 hover:bg-dark-600/50 hover:text-gray-200"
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
                  <h3 className="text-lg font-medium text-white mb-4">
                    Audio Settings
                  </h3>

                  {/* Audio Feedback */}
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <label className="text-sm font-medium text-gray-300">
                        Audio Feedback
                      </label>
                      <p className="text-xs text-gray-500">
                        Play sounds for recording start/stop and notifications
                      </p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() =>
                          handlePreferenceChange(
                            "audioFeedbackEnabled",
                            !preferences.audioFeedbackEnabled,
                          )
                        }
                        aria-label="Toggle audio feedback"
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                          preferences.audioFeedbackEnabled
                            ? "bg-neon-blue"
                            : "bg-dark-600"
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
                          className="text-xs bg-neon-blue/10 text-neon-blue px-2 py-1 rounded hover:bg-neon-blue/20 transition-colors border border-neon-blue/30"
                        >
                          Test
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Voice Volume */}
                  <div className="py-3">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-sm font-medium text-gray-300">
                        Voice Output Volume
                      </label>
                      <span className="text-sm text-gray-400">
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
                          parseFloat(e.target.value),
                        )
                      }
                      title="Voice output volume"
                      className="w-full"
                    />
                  </div>

                  {/* Microphone Sensitivity */}
                  <div className="py-3">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-sm font-medium text-gray-300">
                        Microphone Sensitivity
                      </label>
                      <span className="text-sm text-gray-400">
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
                          parseFloat(e.target.value),
                        )
                      }
                      title="Microphone sensitivity"
                      className="w-full"
                    />
                  </div>

                  {/* Voice Activity Detection Sensitivity */}
                  <div className="py-3">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-sm font-medium text-gray-300">
                        VAD Sensitivity
                      </label>
                      <span className="text-sm text-gray-400">
                        {Math.round((preferences as any).vadThreshold * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0.01"
                      max="0.1"
                      step="0.005"
                      value={(preferences as any).vadThreshold}
                      onChange={(e) =>
                        handlePreferenceChange("vadThreshold" as any, parseFloat(e.target.value))
                      }
                      title="Voice activity detection sensitivity"
                      className="w-full"
                    />
                    <p className="text-xs text-gray-400 mt-1">Lower = more sensitive, Higher = stops more aggressively on silence</p>
                  </div>

                  {/* Audio Enhancement Options */}
                  <div className="space-y-3">
                    <h4 className="text-sm font-medium text-gray-300">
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
                          <label className="text-sm text-gray-300">
                            {option.label}
                          </label>
                          <p className="text-xs text-gray-500">{option.desc}</p>
                        </div>
                        <button
                          onClick={() =>
                            handlePreferenceChange(
                              option.key as any,
                              !preferences[
                                option.key as keyof typeof preferences
                              ],
                            )
                          }
                          aria-label={`Toggle ${option.label}`}
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            preferences[option.key as keyof typeof preferences]
                              ? "bg-neon-blue"
                              : "bg-dark-600"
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
                  <h3 className="text-lg font-medium text-white mb-4">
                    Visual Settings
                  </h3>

                  {/* Font Size */}
                  <div className="py-3">
                    <label className="text-sm font-medium text-gray-300 mb-3 block">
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
                              size.value as any,
                            )
                          }
                          className={`p-3 rounded-lg border-2 transition-colors ${
                            preferences.fontSize === size.value
                              ? "border-neon-blue bg-neon-blue/10 text-neon-blue"
                              : "border-dark-600 hover:border-dark-500 text-gray-300"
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
                    <h4 className="text-sm font-medium text-gray-300">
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
                          <label className="text-sm text-gray-300">
                            {option.label}
                          </label>
                          <p className="text-xs text-gray-500">{option.desc}</p>
                        </div>
                        <button
                          onClick={() =>
                            handlePreferenceChange(
                              option.key as any,
                              !preferences[
                                option.key as keyof typeof preferences
                              ],
                            )
                          }
                          aria-label={`Toggle ${option.label}`}
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            preferences[option.key as keyof typeof preferences]
                              ? "bg-neon-blue"
                              : "bg-dark-600"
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

            {/* Models Settings */}
            {activeTab === "models" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-medium text-white mb-4">
                    Model Management
                  </h3>

                  {/* STT Model (Whisper) */}
                  <div className="p-4 rounded-xl bg-dark-800/50 border border-dark-600/50 mb-4">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="font-medium text-white">Speech-to-Text</h4>
                      <span className="text-xs text-gray-500">Whisper tiny.en ~150MB</span>
                    </div>
                    <div className="flex items-center space-x-2 mb-2">
                      <div className={`w-2 h-2 rounded-full ${
                        workerStatus?.stt === "ready" ? "bg-neon-green" : workerStatus?.stt === "loading" || workerStatus?.stt === "initializing" ? "bg-neon-yellow animate-pulse" : "bg-red-500"
                      }`} />
                      <span className="text-sm text-gray-400">
                        {workerStatus?.stt === "ready" ? "Loaded" : workerStatus?.stt === "loading" || workerStatus?.stt === "initializing" ? sttDownloadProgress > 0 && sttDownloadProgress < 1 ? `Downloading (${Math.round(sttDownloadProgress * 100)}%)...` : "Loading..." : workerStatus?.stt === "fallback" ? "Fallback mode" : "Not initialized"}
                      </span>
                    </div>
                    {sttDownloadProgress > 0 && sttDownloadProgress < 1 && (
                      <div className="w-full bg-dark-700 rounded-full h-2 mb-2">
                        <div className="h-2 rounded-full bg-neon-blue transition-all duration-300" style={{ width: `${Math.round(sttDownloadProgress * 100)}%` }} />
                      </div>
                    )}
                  </div>

                  {/* LLM Model (LaMini) */}
                  <div className="p-4 rounded-xl bg-dark-800/50 border border-dark-600/50">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="font-medium text-white">Local AI</h4>
                      <span className="text-xs text-gray-500">LaMini ~250MB</span>
                    </div>
                    <div className="flex items-center space-x-2 mb-2">
                      <div className={`w-2 h-2 rounded-full ${
                        llm.state.status === "ready" ? "bg-neon-green" : llm.state.status === "loading" || llm.state.status === "initializing" ? "bg-neon-yellow animate-pulse" : "bg-red-500"
                      }`} />
                      <span className="text-sm text-gray-400">
                        {llm.state.status === "ready" ? "Loaded" : llm.state.status === "loading" || llm.state.status === "initializing" ? llm.state.progress > 0 && llm.state.progress < 1 ? `Downloading (${Math.round(llm.state.progress * 100)}%)...` : "Loading..." : llm.state.status === "error" ? `Error: ${llm.state.error}` : "Idle"}
                      </span>
                    </div>
                    {llm.state.progress > 0 && llm.state.progress < 1 && (
                      <div className="w-full bg-dark-700 rounded-full h-2 mb-2">
                        <div className="h-2 rounded-full bg-neon-purple transition-all duration-300" style={{ width: `${Math.round(llm.state.progress * 100)}%` }} />
                      </div>
                    )}
                    {llm.state.status !== "ready" && (
                      <button
                        onClick={() => llm.startLoad()}
                        className="mt-2 text-xs bg-neon-blue/10 text-neon-blue px-3 py-1.5 rounded-lg hover:bg-neon-blue/20 transition-colors border border-neon-blue/30"
                      >
                        {llm.state.status === "error" ? "Retry" : "Load Model"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Accessibility Settings */}
            {activeTab === "accessibility" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-medium text-white mb-4">
                    Accessibility Settings
                  </h3>

                  <div className="space-y-3">
                    {[
                      {
                        key: "screenReaderSupport",
                        label: "Screen Reader Support",
                        desc: "Enable live announcements for screen readers",
                      },
                      {
                        key: "keyboardNavigation",
                        label: "Keyboard Navigation",
                        desc: "Enable global keyboard shortcuts (Ctrl+R, Ctrl+S, Ctrl+H)",
                      },
                      {
                        key: "voiceCommands",
                        label: "Voice Commands",
                        desc: "Control the app using voice commands like 'stop' or 'clear'",
                      },
                    ].map((option) => (
                      <div
                        key={option.key}
                        className="flex items-center justify-between py-2"
                      >
                        <div>
                          <label className="text-sm text-gray-300">
                            {option.label}
                          </label>
                          <p className="text-xs text-gray-500">{option.desc}</p>
                        </div>
                        <button
                          onClick={() =>
                            handlePreferenceChange(
                              option.key as any,
                              !preferences[
                                option.key as keyof typeof preferences
                              ],
                            )
                          }
                          aria-label={`Toggle ${option.label}`}
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            preferences[option.key as keyof typeof preferences]
                              ? "bg-neon-blue"
                              : "bg-dark-600"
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

            {/* Behavior Settings */}
            {activeTab === "behavior" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-medium text-white mb-4">
                    Behavior Settings
                  </h3>

                  <div className="space-y-3">
                    {[
                      {
                        key: "autoStartRecording",
                        label: "Auto-Start Recording",
                        desc: "Automatically begin listening when the app opens",
                      },
                      {
                        key: "continuousListening",
                        label: "Continuous Listening",
                        desc: "Keep listening after processing a response",
                      },
                      {
                        key: "confirmations",
                        label: "Confirmation Prompts",
                        desc: "Ask for confirmation before clearing conversations",
                      },
                      {
                        key: "smartRetry",
                        label: "Smart Retry",
                        desc: "Automatically retry failed requests with back-off",
                      },
                    ].map((option) => (
                      <div
                        key={option.key}
                        className="flex items-center justify-between py-2"
                      >
                        <div>
                          <label className="text-sm text-gray-300">
                            {option.label}
                          </label>
                          <p className="text-xs text-gray-500">{option.desc}</p>
                        </div>
                        <button
                          onClick={() =>
                            handlePreferenceChange(
                              option.key as any,
                              !preferences[
                                option.key as keyof typeof preferences
                              ],
                            )
                          }
                          aria-label={`Toggle ${option.label}`}
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            preferences[option.key as keyof typeof preferences]
                              ? "bg-neon-blue"
                              : "bg-dark-600"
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

            {/* Advanced Settings */}
            {activeTab === "advanced" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-medium text-white mb-4">
                    Advanced Settings
                  </h3>

                  {/* Language */}
                  <div className="py-3">
                    <label className="text-sm font-medium text-gray-300 mb-2 block">
                      Preferred Language
                    </label>
                    <select
                      value={preferences.preferredLanguage}
                      onChange={(e) =>
                        handlePreferenceChange(
                          "preferredLanguage",
                          e.target.value,
                        )
                      }
                      title="Preferred language"
                      className="w-full bg-dark-700 border border-dark-600 text-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-neon-blue/50"
                    >
                      <option value="en-US">English (US)</option>
                      <option value="en-GB">English (UK)</option>
                      <option value="es-ES">Spanish</option>
                      <option value="fr-FR">French</option>
                      <option value="de-DE">German</option>
                      <option value="ja-JP">Japanese</option>
                      <option value="zh-CN">Chinese (Simplified)</option>
                      <option value="hi-IN">Hindi</option>
                    </select>
                  </div>

                  {/* API Timeout */}
                  <div className="py-3">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-sm font-medium text-gray-300">
                        API Timeout
                      </label>
                      <span className="text-sm text-gray-400">
                        {preferences.apiTimeout / 1000}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min="5000"
                      max="30000"
                      step="1000"
                      value={preferences.apiTimeout}
                      onChange={(e) =>
                        handlePreferenceChange(
                          "apiTimeout",
                          parseInt(e.target.value),
                        )
                      }
                      title="API timeout duration"
                      className="w-full"
                    />
                  </div>

                  {/* Max Recording Duration */}
                  <div className="py-3">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-sm font-medium text-gray-300">
                        Max Recording Duration
                      </label>
                      <span className="text-sm text-gray-400">
                        {Math.round(preferences.maxRecordingDuration / 60000)}
                        min
                      </span>
                    </div>
                    <input
                      type="range"
                      min="30000"
                      max="600000"
                      step="30000"
                      value={preferences.maxRecordingDuration}
                      onChange={(e) =>
                        handlePreferenceChange(
                          "maxRecordingDuration",
                          parseInt(e.target.value),
                        )
                      }
                      title="Maximum recording duration"
                      className="w-full"
                    />
                  </div>

                  {/* Offline Mode Toggle */}
                  <div className="flex items-center justify-between py-3 border-t border-dark-600/50 mt-3">
                    <div>
                      <label className="text-sm font-medium text-gray-300">
                        Force Offline Mode
                      </label>
                      <p className="text-xs text-gray-500">
                        Disable network requests and use only local processing
                      </p>
                    </div>
                    <button
                      onClick={() =>
                        handlePreferenceChange(
                          "offlineMode",
                          !preferences.offlineMode,
                        )
                      }
                      aria-label="Toggle offline mode"
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                        preferences.offlineMode ? "bg-neon-blue" : "bg-dark-600"
                      }`}
                    >
                      <span
                        className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                          preferences.offlineMode
                            ? "translate-x-5"
                            : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Speech Model Status */}
                  <div className="py-3 border-t border-dark-600/50">
                    <label className="text-sm font-medium text-gray-300 mb-2 block">
                      Speech Model Status
                    </label>
                    <div className="flex items-center space-x-2">
                      <div className={`w-2 h-2 rounded-full ${
                        workerStatus?.stt === "ready" ? "bg-neon-green" : workerStatus?.stt === "loading" ? "bg-neon-yellow animate-pulse" : "bg-red-500"
                      }`} />
                      <span className="text-sm text-gray-400">
                        {workerStatus?.stt === "ready" ? "Whisper tiny.en loaded" : workerStatus?.stt === "loading" ? sttDownloadProgress > 0 && sttDownloadProgress < 1 ? `Downloading (${Math.round(sttDownloadProgress * 100)}%)...` : "Loading..." : "Not initialized"}
                      </span>
                    </div>
                    {sttDownloadProgress > 0 && sttDownloadProgress < 1 && (
                      <div className="w-full bg-dark-700 rounded-full h-1.5 mt-2">
                        <div className="h-1.5 rounded-full bg-neon-blue transition-all duration-300" style={{ width: `${Math.round(sttDownloadProgress * 100)}%` }} />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-6 border-t border-dark-600/50">
          <button
            onClick={resetPreferences}
            className="flex items-center space-x-2 px-4 py-2 text-gray-400 hover:text-white transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reset to Defaults</span>
          </button>

          <div className="flex items-center space-x-3">
            <button
              onClick={onClose}
              className="px-4 py-2 text-gray-400 hover:text-white transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={() => {
                setHasUnsavedChanges(false);
                onClose();
              }}
              className="flex items-center space-x-2 px-4 py-2 bg-neon-blue text-dark-900 font-semibold rounded-lg hover:bg-neon-blue/90 transition-colors"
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
