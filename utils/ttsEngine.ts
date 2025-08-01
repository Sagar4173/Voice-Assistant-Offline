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

      // Since we can't capture the actual audio output from Speech Synthesis API,
      // we'll create a mock audio buffer that represents the synthesis
      const estimatedDuration = this.estimateDuration(text, options.rate || 1);
      const sampleRate = 22050;
      const samples = Math.floor(estimatedDuration * sampleRate);

      utterance.onstart = () => {
        // TTS synthesis started
      };

      utterance.onend = () => {
        // TTS synthesis completed
        const audioBuffer = this.createMockAudioBuffer(samples, sampleRate);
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

  private createMockAudioBuffer(
    samples: number,
    sampleRate: number
  ): Float32Array {
    // Create a buffer that represents the speech synthesis
    // This is a placeholder since we can't capture the actual Web Speech API output
    const buffer = new Float32Array(samples);

    // Generate a pattern that represents speech-like audio
    for (let i = 0; i < samples; i++) {
      const t = i / sampleRate;
      const freq1 = 100 + Math.sin(t * 2) * 50; // Fundamental frequency variation
      const freq2 = freq1 * 2;
      const freq3 = freq1 * 3;

      // Create speech-like waveform with formants
      const amplitude = Math.exp(-t * 0.5) * (0.5 + 0.5 * Math.sin(t * 10));
      const sample =
        (0.4 * Math.sin(2 * Math.PI * freq1 * t) +
          0.2 * Math.sin(2 * Math.PI * freq2 * t) +
          0.1 * Math.sin(2 * Math.PI * freq3 * t)) *
        amplitude *
        0.3;

      buffer[i] = sample;
    }

    return buffer;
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
