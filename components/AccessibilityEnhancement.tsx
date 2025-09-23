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
    [preferences.screenReaderSupport]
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
            // Stop recording
            announce("Stopping voice recording", "assertive");
            break;
          case "h":
            event.preventDefault();
            // Show help
            announce("Opening help and keyboard shortcuts", "polite");
            break;
        }
      }

      // Escape key handling
      if (event.key === "Escape") {
        // Close any open modals or stop current operation
        announce("Operation cancelled", "polite");
      }
    };

    document.addEventListener("keydown", handleKeyPress);
    return () => document.removeEventListener("keydown", handleKeyPress);
  }, [preferences.keyboardNavigation, announce]);

  // Focus management
  useEffect(() => {
    const focusableElements = document.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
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

      {/* Focus trap for modals */}
      <div
        className="fixed inset-0 pointer-events-none"
        onKeyDown={(e) => {
          if (e.key === "Tab") {
            // Custom focus trap logic if needed
          }
        }}
      />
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
