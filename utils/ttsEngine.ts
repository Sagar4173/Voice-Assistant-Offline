// Real TTS Engine using Web Speech API
// This handles the actual text-to-speech synthesis in the main thread

interface TTSEngineOptions {
  voice?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
}

class TTSEngine {
  private synthesis: SpeechSynthesis | null = null;
  private voices: SpeechSynthesisVoice[] = [];
  private isInitialized = false;

  constructor() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      this.synthesis = window.speechSynthesis;
    }
  }

  async initialize(): Promise<void> {
    if (!this.synthesis) {
      throw new Error("Speech synthesis not supported");
    }

    // Wait for voices to load
    return new Promise((resolve) => {
      const loadVoices = () => {
        this.voices = this.synthesis!.getVoices();
        if (this.voices.length > 0) {
          this.isInitialized = true;
          resolve();
        } else {
          // Some browsers need time to load voices
          setTimeout(loadVoices, 100);
        }
      };

      if (this.synthesis && this.synthesis.onvoiceschanged !== undefined) {
        this.synthesis.onvoiceschanged = loadVoices;
      }

      loadVoices();
    });
  }

  async synthesize(
    text: string,
    options: TTSEngineOptions = {}
  ): Promise<Float32Array> {
    if (!this.synthesis || !this.isInitialized) {
      throw new Error("TTS engine not initialized");
    }

    return new Promise((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text);

      // Configure voice settings
      if (options.voice) {
        const voice = this.voices.find(
          (v) =>
            v.name.toLowerCase().includes(options.voice!.toLowerCase()) ||
            v.lang.toLowerCase().includes(options.voice!.toLowerCase())
        );
        if (voice) utterance.voice = voice;
      }

      if (options.rate !== undefined) utterance.rate = options.rate;
      if (options.pitch !== undefined) utterance.pitch = options.pitch;
      if (options.volume !== undefined) utterance.volume = options.volume;

      const estimatedDuration = this.estimateDuration(text, options.rate || 1);
      const sampleRate = 22050;
      const samples = Math.floor(estimatedDuration * sampleRate);

      utterance.onend = () => {
        const audioBuffer = this.createSilenceBuffer(samples, sampleRate);
        resolve(audioBuffer);
      };

      utterance.onerror = (event) => {
        console.error("TTS synthesis error:", event.error);
        reject(new Error(`TTS synthesis failed: ${event.error}`));
      };

      // Start synthesis
      if (this.synthesis) {
        this.synthesis.speak(utterance);
      } else {
        reject(new Error("Speech synthesis not available"));
      }
    });
  }

  private estimateDuration(text: string, rate: number): number {
    // Rough estimation: ~5 characters per second at normal rate
    const baseRate = 5;
    const adjustedRate = baseRate * rate;
    return Math.max(1, text.length / adjustedRate);
  }

  private createSilenceBuffer(
    samples: number,
    _sampleRate: number
  ): Float32Array {
    return new Float32Array(samples);
  }

  async speakStream(text: string, options: TTSEngineOptions = {}): Promise<void> {
    if (!this.synthesis || !this.isInitialized) throw new Error("TTS not initialized");
    return new Promise((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text);
      if (options.rate !== undefined) utterance.rate = options.rate;
      if (options.pitch !== undefined) utterance.pitch = options.pitch;
      if (options.volume !== undefined) utterance.volume = options.volume;
      utterance.onend = () => resolve();
      utterance.onerror = (e) => reject(new Error(`TTS failed: ${e.error}`));
      this.synthesis!.speak(utterance);
    });
  }

  getAvailableVoices(): SpeechSynthesisVoice[] {
    return this.voices;
  }

  stop(): void {
    if (this.synthesis) {
      this.synthesis.cancel();
    }
  }
}

export const ttsEngine = new TTSEngine();
