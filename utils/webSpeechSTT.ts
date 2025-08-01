// Web Speech API fallback for speech recognition
// This file provides real speech recognition when Whisper WASM is not available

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
      // Debug: Web Speech API not supported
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
      }
    };

    this.recognition.onerror = (event: any) => {
      console.error("WebSpeechSTT: Recognition error:", event.error);
      if (this.currentReject) {
        this.currentReject(
          new Error(`Speech recognition error: ${event.error}`)
        );
        this.currentReject = null;
      }
    };

    this.recognition.onend = () => {
      this.isListening = false;
    };
  }

  async recognizeFromAudio(
    audioData: Float32Array
  ): Promise<SpeechRecognitionResult> {
    // For Web Speech API, we need to start recognition and let the user speak
    // We can't process pre-recorded audio directly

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

        // Set a timeout to ensure we don't wait forever
        setTimeout(() => {
          if (this.isListening && this.currentReject) {
            this.currentReject(new Error("Speech recognition timeout"));
            this.currentReject = null;
            this.recognition.stop();
          }
        }, 10000); // 10 second timeout
      } catch (error) {
        this.currentReject = null;
        reject(new Error(`Failed to start speech recognition: ${error}`));
      }
    });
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
      this.recognition.stop();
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

  recognizeFromAudio(
    audioData: Float32Array
  ): Promise<SpeechRecognitionResult> {
    return this.getInstance().recognizeFromAudio(audioData);
  },

  stop() {
    return this.getInstance().stop();
  },
};
