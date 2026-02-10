// Advanced Accessibility Enhancement Component
import React, { useEffect, useRef, useState } from "react";
import { useUserPreferences } from "@/hooks/useUserPreferences";

interface AccessibilityEnhancementProps {
  children: React.ReactNode;
}

export default function AccessibilityEnhancement({
  children,
}: AccessibilityEnhancementProps) {
  const { preferences } = useUserPreferences();
  const [announceMessage, setAnnounceMessage] = useState("");
  const [showHelpDialog, setShowHelpDialog] = useState(false);
  const announcementRef = useRef<HTMLDivElement>(null);

  // Live announcements for screen readers
  const announce = React.useCallback(
    (message: string, priority: "polite" | "assertive" = "polite") => {
      if (preferences.screenReaderSupport) {
        setAnnounceMessage(message);

        // Clear after announcement
        setTimeout(() => setAnnounceMessage(""), 1000);
      }
    },
    [preferences.screenReaderSupport],
  );

  // Keyboard navigation enhancement
  useEffect(() => {
    if (!preferences.keyboardNavigation) return;

    const handleKeyPress = (event: KeyboardEvent) => {
      // Global keyboard shortcuts
      if (event.ctrlKey || event.metaKey) {
        switch (event.key) {
          case "r":
            event.preventDefault();
            // Trigger recording
            announce("Starting voice recording", "assertive");
            document
              .querySelector('[data-testid="voice-recorder-button"]')
              ?.dispatchEvent(new Event("click", { bubbles: true }));
            break;
          case "s":
            event.preventDefault();
            // Stop any ongoing speech synthesis
            if (typeof window !== "undefined" && window.speechSynthesis) {
              window.speechSynthesis.cancel();
            }
            announce("Stopping voice output", "assertive");
            break;
          case "h":
            event.preventDefault();
            // Toggle help dialog
            setShowHelpDialog((prev) => !prev);
            announce("Toggling keyboard shortcuts help", "polite");
            break;
        }
      }

      // Escape key handling
      if (event.key === "Escape") {
        // Close help dialog if open
        if (showHelpDialog) {
          setShowHelpDialog(false);
        }
        // Cancel any ongoing speech
        if (typeof window !== "undefined" && window.speechSynthesis) {
          window.speechSynthesis.cancel();
        }
        announce("Operation cancelled", "polite");
      }
    };

    document.addEventListener("keydown", handleKeyPress);
    return () => document.removeEventListener("keydown", handleKeyPress);
  }, [preferences.keyboardNavigation, announce, showHelpDialog]);

  // Focus management
  useEffect(() => {
    const focusableElements = document.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );

    focusableElements.forEach((element, index) => {
      element.setAttribute("data-focus-index", index.toString());
    });
  }, []);

  // High contrast mode
  useEffect(() => {
    if (preferences.highContrast) {
      document.body.classList.add("high-contrast");
    } else {
      document.body.classList.remove("high-contrast");
    }
  }, [preferences.highContrast]);

  // Font size adjustment
  useEffect(() => {
    const root = document.documentElement;
    switch (preferences.fontSize) {
      case "small":
        root.style.fontSize = "14px";
        break;
      case "large":
        root.style.fontSize = "18px";
        break;
      default:
        root.style.fontSize = "16px";
    }
  }, [preferences.fontSize]);

  // Reduced motion
  useEffect(() => {
    if (preferences.reducedMotion) {
      document.body.classList.add("reduce-motion");
    } else {
      document.body.classList.remove("reduce-motion");
    }
  }, [preferences.reducedMotion]);

  return (
    <>
      {/* Screen reader announcements */}
      <div
        ref={announcementRef}
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        role="status"
      >
        {announceMessage}
      </div>

      {/* Skip to main content link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 z-50 bg-blue-500 text-white px-4 py-2 rounded"
      >
        Skip to main content
      </a>

      {/* Keyboard shortcuts help */}
      {preferences.keyboardNavigation && (
        <div className="sr-only">
          <h2>Keyboard Shortcuts</h2>
          <ul>
            <li>Ctrl+R or Cmd+R: Start/Stop recording</li>
            <li>Ctrl+S or Cmd+S: Stop current operation</li>
            <li>Ctrl+H or Cmd+H: Show help</li>
            <li>Escape: Cancel current operation</li>
            <li>Tab: Navigate between controls</li>
            <li>Enter/Space: Activate button</li>
          </ul>
        </div>
      )}

      {/* Main content */}
      <div id="main-content" tabIndex={-1}>
        {children}
      </div>

      {/* Keyboard shortcuts help dialog */}
      {showHelpDialog && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div
            className="bg-dark-800/95 backdrop-blur-xl border border-dark-600/50 rounded-2xl max-w-md w-full p-6 shadow-2xl"
            role="dialog"
            aria-label="Keyboard shortcuts"
          >
            <h2 className="text-lg font-semibold text-white mb-4">
              Keyboard Shortcuts
            </h2>
            <div className="space-y-3">
              {[
                { keys: "Ctrl + R", action: "Start / Stop recording" },
                { keys: "Ctrl + S", action: "Stop voice output" },
                { keys: "Ctrl + H", action: "Toggle this help dialog" },
                { keys: "Escape", action: "Cancel current operation" },
                { keys: "Tab", action: "Navigate between controls" },
                { keys: "Enter / Space", action: "Activate button" },
              ].map((shortcut) => (
                <div
                  key={shortcut.keys}
                  className="flex items-center justify-between py-1"
                >
                  <kbd className="px-2 py-1 bg-dark-700 border border-dark-600 rounded text-xs text-neon-blue font-mono">
                    {shortcut.keys}
                  </kbd>
                  <span className="text-sm text-gray-300">
                    {shortcut.action}
                  </span>
                </div>
              ))}
            </div>
            <button
              onClick={() => setShowHelpDialog(false)}
              className="mt-6 w-full px-4 py-2 bg-neon-blue text-dark-900 font-semibold rounded-lg hover:bg-neon-blue/90 transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// CSS for accessibility enhancements
export const AccessibilityStyles = `
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .sr-only:focus {
    position: static;
    width: auto;
    height: auto;
    padding: inherit;
    margin: inherit;
    overflow: visible;
    clip: auto;
    white-space: normal;
  }

  .high-contrast {
    filter: contrast(150%) brightness(110%);
  }

  .high-contrast button {
    border: 2px solid currentColor !important;
  }

  .reduce-motion * {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }

  /* Focus indicators */
  button:focus-visible,
  [role="button"]:focus-visible {
    outline: 3px solid #3b82f6;
    outline-offset: 2px;
  }

  /* High contrast mode */
  @media (prefers-contrast: high) {
    .high-contrast-auto {
      filter: contrast(150%) brightness(110%);
    }
  }

  /* Reduced motion */
  @media (prefers-reduced-motion: reduce) {
    .motion-safe {
      animation: none !important;
      transition: none !important;
    }
  }
`;
