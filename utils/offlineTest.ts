// Simple offline test utility
// To use: Open browser dev tools, go to Network tab, click "Offline" checkbox

export const testOfflineFunctionality = () => {
  console.log("=== OFFLINE FUNCTIONALITY TEST ===");

  // Test 1: Service Worker Registration
  console.log("1. Checking Service Worker...");
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      if (registrations.length > 0) {
        console.log("✓ Service Worker registered:", registrations[0].scope);
      } else {
        console.log("✗ No Service Worker found");
      }
    });
  } else {
    console.log("✗ Service Worker not supported");
  }

  // Test 2: Cache Storage
  console.log("2. Checking Cache Storage...");
  if ("caches" in window) {
    caches.keys().then((cacheNames) => {
      console.log("✓ Available caches:", cacheNames);

      // Check critical files in cache
      if (cacheNames.length > 0) {
        const criticalFiles = [
          "/workers/stt-worker.js",
          "/workers/tts-worker.js",
          "/models/whisper-base.wasm",
          "/models/tts-model.bin",
        ];

        cacheNames[0] &&
          caches.open(cacheNames[0]).then((cache) => {
            Promise.all(criticalFiles.map((file) => cache.match(file))).then(
              (matches) => {
                const cached = matches.filter(Boolean);
                console.log(
                  `✓ Critical files cached: ${cached.length}/${criticalFiles.length}`
                );

                criticalFiles.forEach((file, index) => {
                  console.log(`  ${matches[index] ? "✓" : "✗"} ${file}`);
                });
              }
            );
          });
      }
    });
  } else {
    console.log("✗ Cache Storage not supported");
  }

  // Test 3: Web Workers
  console.log("3. Checking Web Workers...");
  if (typeof Worker !== "undefined") {
    console.log("✓ Web Workers supported");

    // Test STT Worker
    try {
      const sttWorker = new Worker("/workers/stt-worker.js");
      console.log("✓ STT Worker can be created");
      sttWorker.terminate();
    } catch (error) {
      console.log(
        "✗ STT Worker failed:",
        error instanceof Error ? error.message : String(error)
      );
    }

    // Test TTS Worker
    try {
      const ttsWorker = new Worker("/workers/tts-worker.js");
      console.log("✓ TTS Worker can be created");
      ttsWorker.terminate();
    } catch (error) {
      console.log(
        "✗ TTS Worker failed:",
        error instanceof Error ? error.message : String(error)
      );
    }
  } else {
    console.log("✗ Web Workers not supported");
  }

  // Test 4: Local Storage
  console.log("4. Checking Local Storage...");
  try {
    const testKey = "offline-test";
    localStorage.setItem(testKey, "test");
    const retrieved = localStorage.getItem(testKey);
    localStorage.removeItem(testKey);

    if (retrieved === "test") {
      console.log("✓ Local Storage working");
    } else {
      console.log("✗ Local Storage not working properly");
    }
  } catch (error) {
    console.log(
      "✗ Local Storage failed:",
      error instanceof Error ? error.message : String(error)
    );
  }

  // Test 5: Online/Offline Detection
  console.log("5. Checking Online/Offline Detection...");
  console.log(`✓ Current status: ${navigator.onLine ? "Online" : "Offline"}`);

  // Test 6: Speech APIs
  console.log("6. Checking Speech APIs...");

  if ("speechSynthesis" in window) {
    console.log("✓ Speech Synthesis API available");
  } else {
    console.log("✗ Speech Synthesis API not available");
  }

  if ("SpeechRecognition" in window || "webkitSpeechRecognition" in window) {
    console.log("✓ Speech Recognition API available");
  } else {
    console.log("✗ Speech Recognition API not available");
  }

  // Test 7: Offline Queue
  console.log("7. Checking Offline Queue...");
  try {
    // Import dynamically to avoid issues in browser
    import("../utils/offlineQueue")
      .then(({ getQueueStatus }) => {
        const status = getQueueStatus();
        console.log(`✓ Offline Queue working - ${status.size} items queued`);
      })
      .catch((error) => {
        console.log(
          "✗ Offline Queue failed:",
          error instanceof Error ? error.message : String(error)
        );
      });
  } catch (error) {
    console.log(
      "✗ Offline Queue failed:",
      error instanceof Error ? error.message : String(error)
    );
  }

  console.log("=== TEST COMPLETE ===");
  console.log("To test offline functionality:");
  console.log("1. Open Chrome DevTools > Network tab");
  console.log('2. Check "Offline" checkbox');
  console.log("3. Try using voice features");
  console.log("4. Check console for offline queue messages");
  console.log('5. Uncheck "Offline" to go back online');
};

// Auto-run test in development
if (typeof window !== "undefined" && process.env.NODE_ENV === "development") {
  setTimeout(testOfflineFunctionality, 2000);
}
