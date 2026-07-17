// Advanced Audio Feedback System for Premium UX
export class AudioFeedbackManager {
  private audioContext: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private isEnabled: boolean = true;

  private async ensureContext() {
    if (this.audioContext) return;
    if (typeof window === "undefined") return;
    try {
      const AudioCtx = AudioContext || (window as any).webkitAudioContext;
      this.audioContext = new AudioCtx();
      this.gainNode = this.audioContext.createGain();
      this.gainNode.connect(this.audioContext.destination);
    } catch (error) {
      console.warn("Audio feedback not available:", error);
    }
  }

  private async ensureResumed() {
    await this.ensureContext();
    if (this.audioContext?.state === "suspended") {
      await this.audioContext.resume();
    }
  }

  setEnabled(enabled: boolean) {
    this.isEnabled = enabled;
  }

  // Create different types of audio feedback
  private createTone(
    frequency: number,
    duration: number,
    type: OscillatorType = "sine"
  ): Promise<void> {
    return new Promise((resolve) => {
      if (!this.audioContext || !this.gainNode || !this.isEnabled) {
        resolve();
        return;
      }

      const oscillator = this.audioContext.createOscillator();
      const envelope = this.audioContext.createGain();

      oscillator.connect(envelope);
      envelope.connect(this.gainNode);

      oscillator.frequency.value = frequency;
      oscillator.type = type;

      // Create smooth envelope
      const now = this.audioContext.currentTime;
      envelope.gain.setValueAtTime(0, now);
      envelope.gain.linearRampToValueAtTime(0.1, now + 0.01);
      envelope.gain.exponentialRampToValueAtTime(0.001, now + duration);

      oscillator.start(now);
      oscillator.stop(now + duration);

      setTimeout(resolve, duration * 1000);
    });
  }

  // Premium audio feedback sounds
  async playRecordingStart() {
    await this.ensureResumed();
    await this.createTone(800, 0.15);
    await this.createTone(1000, 0.1);
  }

  async playRecordingStop() {
    await this.ensureResumed();
    await this.createTone(1000, 0.15);
    await this.createTone(600, 0.1);
  }

  async playSuccess() {
    await this.ensureResumed();
    await this.createTone(523.25, 0.2);
    await this.createTone(659.25, 0.2);
    await this.createTone(783.99, 0.3);
  }

  async playError() {
    await this.ensureResumed();
    await this.createTone(300, 0.2);
    await this.createTone(250, 0.2);
    await this.createTone(200, 0.3);
  }

  async playNotification() {
    await this.ensureResumed();
    await this.createTone(800, 0.1);
    await this.createTone(1200, 0.1);
  }

  async playProcessing() {
    await this.ensureResumed();
    for (let i = 0; i < 3; i++) {
      await this.createTone(400 + i * 100, 0.1, "triangle");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async playConnected() {
    await this.ensureResumed();
    await this.createTone(440, 0.1);
    await this.createTone(554.37, 0.1);
    await this.createTone(659.25, 0.2);
  }

  async playDisconnected() {
    await this.ensureResumed();
    await this.createTone(659.25, 0.1);
    await this.createTone(554.37, 0.1);
    await this.createTone(440, 0.2);
  }

  // Cleanup
  dispose() {
    if (this.audioContext) {
      this.audioContext.close();
    }
  }
}

export const audioFeedback = new AudioFeedbackManager();
