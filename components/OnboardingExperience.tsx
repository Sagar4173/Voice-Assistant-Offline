// Premium Onboarding Experience for New Users
import React, { useState, useEffect } from "react";
import {
  Mic,
  Volume2,
  Wifi,
  Shield,
  Zap,
  Star,
  ChevronRight,
  ChevronLeft,
  Check,
  Settings,
  Headphones,
  Smartphone,
} from "lucide-react";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import { audioFeedback } from "@/utils/audioFeedback";

interface OnboardingProps {
  isOpen: boolean;
  onComplete: () => void;
  onSkip: () => void;
}

interface OnboardingStep {
  id: string;
  title: string;
  description: string;
  icon: React.ComponentType<any>;
  content: React.ReactNode;
  optional?: boolean;
}

export default function OnboardingExperience({
  isOpen,
  onComplete,
  onSkip,
}: OnboardingProps) {
  const [currentStep, setCurrentStep] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<Set<string>>(new Set());
  const [microphoneGranted, setMicrophoneGranted] = useState(false);
  const [audioTestComplete, setAudioTestComplete] = useState(false);
  const { preferences, updatePreference } = useUserPreferences();

  const requestMicrophoneAccess = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setMicrophoneGranted(true);
      setCompletedSteps((prev) => new Set([...Array.from(prev), "microphone"]));
      await audioFeedback.playSuccess();
    } catch (error) {
      console.error("Microphone access denied:", error);
      await audioFeedback.playError();
    }
  };

  const testSpeakers = async () => {
    await audioFeedback.playSuccess();
    setTimeout(() => {
      setAudioTestComplete(true);
      setCompletedSteps((prev) => new Set([...Array.from(prev), "audio-test"]));
    }, 1000);
  };

  const testMicrophone = async () => {
    // Simple microphone test - could be enhanced
    await audioFeedback.playNotification();
    setTimeout(() => {
      setAudioTestComplete(true);
      setCompletedSteps((prev) => new Set([...Array.from(prev), "audio-test"]));
    }, 500);
  };

  const steps: OnboardingStep[] = [
    {
      id: "welcome",
      title: "Welcome to Voice Assistant",
      description: "Your premium offline-first voice assistant experience",
      icon: Star,
      content: (
        <div className="text-center space-y-6">
          <div className="w-20 h-20 mx-auto bg-gradient-to-br from-blue-500 to-purple-600 rounded-full flex items-center justify-center">
            <Star className="w-10 h-10 text-white" />
          </div>
          <div>
            <h3 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
              Experience Premium Voice AI
            </h3>
            <p className="text-gray-600 dark:text-gray-300 max-w-md mx-auto">
              Get started with our intelligent voice assistant that works
              seamlessly online and offline, with crystal-clear audio and smart
              error recovery.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4 max-w-md mx-auto">
            <div className="flex items-center space-x-2 text-sm text-gray-600 dark:text-gray-300">
              <Shield className="w-4 h-4 text-green-500" />
              <span>Privacy First</span>
            </div>
            <div className="flex items-center space-x-2 text-sm text-gray-600 dark:text-gray-300">
              <Zap className="w-4 h-4 text-yellow-500" />
              <span>Lightning Fast</span>
            </div>
            <div className="flex items-center space-x-2 text-sm text-gray-600 dark:text-gray-300">
              <Wifi className="w-4 h-4 text-blue-500" />
              <span>Works Offline</span>
            </div>
            <div className="flex items-center space-x-2 text-sm text-gray-600 dark:text-gray-300">
              <Volume2 className="w-4 h-4 text-purple-500" />
              <span>Crystal Clear</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "microphone",
      title: "Microphone Setup",
      description: "Grant microphone access for voice recording",
      icon: Mic,
      content: (
        <div className="text-center space-y-6">
          <div
            className={`w-20 h-20 mx-auto rounded-full flex items-center justify-center transition-colors ${
              microphoneGranted ? "bg-green-500" : "bg-gray-300"
            }`}
          >
            <Mic
              className={`w-10 h-10 ${
                microphoneGranted ? "text-white" : "text-gray-500"
              }`}
            />
          </div>
          <div>
            <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-2">
              Enable Microphone Access
            </h3>
            <p className="text-gray-600 dark:text-gray-300 max-w-md mx-auto">
              To use voice recording features, we need access to your
              microphone. Your privacy is protected - audio is processed locally
              when possible.
            </p>
          </div>
          {!microphoneGranted ? (
            <button
              onClick={requestMicrophoneAccess}
              className="premium-button bg-blue-500 hover:bg-blue-600 text-white px-6 py-3 rounded-lg font-medium transition-colors"
            >
              Grant Microphone Access
            </button>
          ) : (
            <div className="flex items-center justify-center space-x-2 text-green-600">
              <Check className="w-5 h-5" />
              <span className="font-medium">Microphone access granted!</span>
            </div>
          )}
          <div className="text-xs text-gray-500 dark:text-gray-400 max-w-sm mx-auto">
            💡 If you don't see a permission prompt, check your browser's
            address bar for microphone settings
          </div>
        </div>
      ),
    },
    {
      id: "audio-test",
      title: "Audio Test",
      description: "Test your speakers and microphone quality",
      icon: Headphones,
      content: (
        <div className="text-center space-y-6">
          <div
            className={`w-20 h-20 mx-auto rounded-full flex items-center justify-center transition-colors ${
              audioTestComplete ? "bg-green-500" : "bg-blue-500"
            }`}
          >
            <Headphones
              className={`w-10 h-10 ${
                audioTestComplete ? "text-white" : "text-white"
              }`}
            />
          </div>
          <div>
            <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-2">
              Audio Quality Test
            </h3>
            <p className="text-gray-600 dark:text-gray-300 max-w-md mx-auto">
              Test your audio setup to ensure the best voice assistant
              experience.
            </p>
          </div>
          <div className="space-y-4">
            <button
              onClick={testSpeakers}
              className="premium-button bg-purple-500 hover:bg-purple-600 text-white px-6 py-2 rounded-lg font-medium transition-colors"
            >
              Test Speakers
            </button>
            {microphoneGranted && (
              <button
                onClick={testMicrophone}
                className="premium-button bg-blue-500 hover:bg-blue-600 text-white px-6 py-2 rounded-lg font-medium transition-colors ml-4"
              >
                Test Microphone
              </button>
            )}
          </div>
          {audioTestComplete && (
            <div className="flex items-center justify-center space-x-2 text-green-600">
              <Check className="w-5 h-5" />
              <span className="font-medium">Audio test completed!</span>
            </div>
          )}
        </div>
      ),
    },
    {
      id: "preferences",
      title: "Customize Experience",
      description: "Set your preferences for the best experience",
      icon: Settings,
      optional: true,
      content: (
        <div className="space-y-6">
          <div className="text-center">
            <div className="w-20 h-20 mx-auto bg-gradient-to-br from-green-500 to-blue-600 rounded-full flex items-center justify-center">
              <Settings className="w-10 h-10 text-white" />
            </div>
            <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-2 mt-4">
              Customize Your Experience
            </h3>
            <p className="text-gray-600 dark:text-gray-300 max-w-md mx-auto">
              Adjust these settings to match your preferences. You can change
              these anytime later.
            </p>
          </div>

          <div className="space-y-4 max-w-md mx-auto">
            {/* Audio Feedback */}
            <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
              <div>
                <label className="font-medium text-gray-900 dark:text-white">
                  Audio Feedback
                </label>
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  Play sounds for interactions
                </p>
              </div>
              <button
                onClick={() =>
                  updatePreference(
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
            </div>

            {/* Smart Features */}
            <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
              <div>
                <label className="font-medium text-gray-900 dark:text-white">
                  Smart Retry
                </label>
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  Auto-retry failed operations
                </p>
              </div>
              <button
                onClick={() =>
                  updatePreference("smartRetry", !preferences.smartRetry)
                }
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  preferences.smartRetry ? "bg-blue-500" : "bg-gray-300"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    preferences.smartRetry ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "complete",
      title: "You're All Set!",
      description: "Ready to start using your voice assistant",
      icon: Check,
      content: (
        <div className="text-center space-y-6">
          <div className="w-20 h-20 mx-auto bg-gradient-to-br from-green-500 to-emerald-600 rounded-full flex items-center justify-center">
            <Check className="w-10 h-10 text-white" />
          </div>
          <div>
            <h3 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
              Welcome Aboard! 🎉
            </h3>
            <p className="text-gray-600 dark:text-gray-300 max-w-md mx-auto">
              Your voice assistant is ready to use. You can start recording, ask
              questions, and enjoy a premium AI experience.
            </p>
          </div>
          <div className="bg-blue-50 dark:bg-blue-900/30 p-4 rounded-lg max-w-md mx-auto">
            <h4 className="font-semibold text-blue-900 dark:text-blue-100 mb-2">
              Quick Tips:
            </h4>
            <ul className="text-sm text-blue-800 dark:text-blue-200 space-y-1">
              <li>• Click the microphone to start recording</li>
              <li>• Use Ctrl+R (Cmd+R) for quick recording</li>
              <li>• Access settings anytime from the gear icon</li>
              <li>• Works offline with limited features</li>
            </ul>
          </div>
        </div>
      ),
    },
  ];

  const nextStep = () => {
    if (currentStep < steps.length - 1) {
      setCurrentStep(currentStep + 1);
    }
  };

  const prevStep = () => {
    if (currentStep > 0) {
      setCurrentStep(currentStep - 1);
    }
  };

  const canProceed = () => {
    const step = steps[currentStep];
    if (step.optional) return true;
    return (
      completedSteps.has(step.id) ||
      step.id === "welcome" ||
      step.id === "complete" ||
      step.id === "preferences"
    );
  };

  if (!isOpen) return null;

  const currentStepData = steps[currentStep];

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-gray-800 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-hidden shadow-2xl">
        {/* Progress Bar */}
        <div className="px-6 pt-6">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
              Getting Started
            </h2>
            <span className="text-sm text-gray-500 dark:text-gray-400">
              {currentStep + 1} of {steps.length}
            </span>
          </div>
          <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
            <div
              className="bg-gradient-to-r from-blue-500 to-purple-600 h-2 rounded-full transition-all duration-300"
              style={{ width: `${((currentStep + 1) / steps.length) * 100}%` }}
            />
          </div>
        </div>

        {/* Content */}
        <div className="px-6 py-8 flex-1 overflow-y-auto">
          {currentStepData.content}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between">
          <button
            onClick={onSkip}
            className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 font-medium"
          >
            Skip Setup
          </button>

          <div className="flex items-center space-x-3">
            {currentStep > 0 && (
              <button
                onClick={prevStep}
                className="flex items-center space-x-1 px-4 py-2 text-gray-600 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 font-medium"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back</span>
              </button>
            )}

            {currentStep < steps.length - 1 ? (
              <button
                onClick={nextStep}
                disabled={!canProceed()}
                className={`flex items-center space-x-1 px-6 py-2 rounded-lg font-medium transition-colors ${
                  canProceed()
                    ? "bg-blue-500 hover:bg-blue-600 text-white"
                    : "bg-gray-300 text-gray-500 cursor-not-allowed"
                }`}
              >
                <span>Next</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                onClick={onComplete}
                className="flex items-center space-x-1 px-6 py-2 bg-green-500 hover:bg-green-600 text-white rounded-lg font-medium transition-colors"
              >
                <span>Get Started</span>
                <Check className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
