// Web Speech API fallback for speech recognition
// This file provides real speech recognition when Whisper WASM is not available
// NOTE: Web Speech API works with live microphone input only — it cannot process
// pre-recorded Float32Array audio buffers. All methods ultimately start a live
// microphone recognition session.

interface SpeechRecognitionResult {
  text: string;
  confidence: number;
  isFinal: boolean;
}

export class WebSpeechSTT {
  private recognition: any = null;
  private isListening = false;
  private currentResolve: ((result: SpeechRecognitionResult) => void) | null =
    null;
  private currentReject: ((error: Error) => void) | null = null;

  constructor() {
    // Only initialize on client side
    if (typeof window !== "undefined") {
      this.initializeRecognition();
    }
  }

  private initializeRecognition() {
    // Check for browser support
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      return;
    }

    this.recognition = new SpeechRecognition();
    this.recognition.continuous = false;
    this.recognition.interimResults = false;
    this.recognition.lang = "en-US";
    this.recognition.maxAlternatives = 1;

    this.recognition.onresult = (event: any) => {
      const result = event.results[0];
      if (result && this.currentResolve) {
        const transcript = result[0].transcript;
        const confidence = result[0].confidence || 0.8;

        this.currentResolve({
          text: transcript,
          confidence,
          isFinal: result.isFinal,
        });
        this.currentResolve = null;
        this.currentReject = null;
      }
    };

    this.recognition.onerror = (event: any) => {
      console.error("WebSpeechSTT: Recognition error:", event.error);
      if (this.currentReject) {
        this.currentReject(
          new Error(`Speech recognition error: ${event.error}`),
        );
        this.currentReject = null;
        this.currentResolve = null;
      }
    };

    this.recognition.onend = () => {
      this.isListening = false;
      // If the session ends without a result (silence, or a stop() before the
      // engine finalised), reject instead of leaving the promise pending.
      if (this.currentReject) {
        const reject = this.currentReject;
        this.currentReject = null;
        this.currentResolve = null;
        reject(new Error("No speech detected"));
      }
    };
  }

  /**
   * Start a live microphone recognition session.
   * Returns a promise that resolves when the user finishes speaking.
   */
  async recognizeLive(): Promise<SpeechRecognitionResult> {
    if (!this.recognition) {
      throw new Error("Speech recognition not available");
    }

    if (this.isListening) {
      this.recognition.stop();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    return new Promise((resolve, reject) => {
      this.currentResolve = resolve;
      this.currentReject = reject;

      try {
        this.isListening = true;
        this.recognition.start();

        // Timeout after 10 seconds
        setTimeout(() => {
          if (this.isListening && this.currentReject) {
            this.currentReject(new Error("Speech recognition timeout"));
            this.currentReject = null;
            this.currentResolve = null;
            try {
              this.recognition.stop();
            } catch {
              // Recognition may already be stopped
            }
          }
        }, 10000);
      } catch (error) {
        this.currentResolve = null;
        this.currentReject = null;
        reject(new Error(`Failed to start speech recognition: ${error}`));
      }
    });
  }

  /**
   * @deprecated Use recognizeLive() instead.
   * Web Speech API cannot process pre-recorded audio buffers.
   * This method ignores the audioData parameter and starts a live mic session.
   */
  async recognizeFromAudio(
    _audioData: Float32Array,
  ): Promise<SpeechRecognitionResult> {
    return this.recognizeLive();
  }

  isSupported(): boolean {
    if (typeof window === "undefined") return false;

    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    return !!SpeechRecognition;
  }

  stop() {
    if (this.recognition && this.isListening) {
      try {
        this.recognition.stop();
      } catch {
        // Recognition may already be stopped
      }
    }
  }
}

// Create instance only if on client side
let webSpeechSTTInstance: WebSpeechSTT | null = null;

export const webSpeechSTT = {
  getInstance(): WebSpeechSTT {
    if (typeof window !== "undefined" && !webSpeechSTTInstance) {
      webSpeechSTTInstance = new WebSpeechSTT();
    }
    return webSpeechSTTInstance || new WebSpeechSTT();
  },

  isSupported(): boolean {
    if (typeof window === "undefined") return false;
    return (
      webSpeechSTTInstance?.isSupported() || new WebSpeechSTT().isSupported()
    );
  },

  recognizeLive(): Promise<SpeechRecognitionResult> {
    return this.getInstance().recognizeLive();
  },

  /** @deprecated Use recognizeLive() */
  recognizeFromAudio(
    audioData: Float32Array,
  ): Promise<SpeechRecognitionResult> {
    return this.getInstance().recognizeFromAudio(audioData);
  },

  stop() {
    return this.getInstance().stop();
  },
};
