import { AudioChunk, AudioConfig } from '@/types';

export function convertAudioBuffer(
  buffer: ArrayBuffer,
  _targetConfig: AudioConfig
): Float32Array {
  const audioData = new Float32Array(buffer.byteLength / 4);
  const view = new DataView(buffer);

  for (let i = 0; i < audioData.length; i++) {
    audioData[i] = view.getFloat32(i * 4, true);
  }

  return audioData;
}

/**
 * Resample audio data to target sample rate
 */
export function resampleAudio(
  audioData: Float32Array,
  originalSampleRate: number,
  targetSampleRate: number
): Float32Array {
  if (originalSampleRate === targetSampleRate) {
    return audioData;
  }

  const ratio = originalSampleRate / targetSampleRate;
  const outputLength = Math.round(audioData.length / ratio);
  const resampled = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const index = Math.floor(srcIndex);
    const fraction = srcIndex - index;

    if (index + 1 < audioData.length) {
      // Linear interpolation
      resampled[i] = audioData[index] * (1 - fraction) + audioData[index + 1] * fraction;
    } else {
      resampled[i] = audioData[index] || 0;
    }
  }

  return resampled;
}

/**
 * Whisper's feature extractor windows a fixed 480000-sample (30 s) window and
 * never resamples, so everything handed to it must already be 16 kHz.
 */
export const WHISPER_SAMPLE_RATE = 16000;

export function toWhisperSampleRate(
  audioData: Float32Array,
  sampleRate: number
): { audioData: Float32Array; sampleRate: number } {
  if (!sampleRate || sampleRate <= 0 || sampleRate === WHISPER_SAMPLE_RATE) {
    return { audioData, sampleRate: WHISPER_SAMPLE_RATE };
  }

  return {
    audioData: resampleAudio(audioData, sampleRate, WHISPER_SAMPLE_RATE),
    sampleRate: WHISPER_SAMPLE_RATE,
  };
}

/** Peak amplitude below which a capture is room noise, not speech. */
export const SPEECH_PEAK_FLOOR = 0.02;
/** Highest boost applied to a quiet-but-audible capture. */
export const MAX_CAPTURE_GAIN = 8;

export interface PreparedCapture {
  audio: Float32Array;
  peak: number;
  gain: number;
}

/**
 * Peak-normalise a capture for Whisper without inventing signal.
 *
 * A near-silent take is returned untouched: amplifying dither to 0.5 only hands
 * the model loud noise, which it answers with an empty or invented transcript.
 */
export function prepareCaptureForWhisper(
  audioData: Float32Array,
): PreparedCapture {
  let peak = 0;
  for (let i = 0; i < audioData.length; i++) {
    const abs = Math.abs(audioData[i]);
    if (abs > peak) peak = abs;
  }

  if (peak < SPEECH_PEAK_FLOOR || peak >= 0.4) {
    return { audio: audioData, peak, gain: 1 };
  }

  const gain = Math.min(0.5 / peak, MAX_CAPTURE_GAIN);
  const audio = new Float32Array(audioData.length);
  for (let i = 0; i < audioData.length; i++) {
    audio[i] = audioData[i] * gain;
  }

  return { audio, peak, gain };
}

/**
 * Apply basic noise reduction to audio data
 */
export function applyNoiseReduction(audioData: Float32Array, threshold = 0.01): Float32Array {
  const filtered = new Float32Array(audioData.length);
  
  for (let i = 0; i < audioData.length; i++) {
    // Simple noise gate - remove samples below threshold
    filtered[i] = Math.abs(audioData[i]) > threshold ? audioData[i] : 0;
  }
  
  return filtered;
}

/**
 * Normalize audio volume
 */
export function normalizeAudio(audioData: Float32Array, targetLevel = 0.8): Float32Array {
  // Find peak amplitude
  let peak = 0;
  for (let i = 0; i < audioData.length; i++) {
    peak = Math.max(peak, Math.abs(audioData[i]));
  }
  
  if (peak === 0) return audioData;
  
  const gain = targetLevel / peak;
  const normalized = new Float32Array(audioData.length);
  
  for (let i = 0; i < audioData.length; i++) {
    normalized[i] = audioData[i] * gain;
  }
  
  return normalized;
}

/**
 * Calculate audio level for visualization
 */
export function calculateAudioLevel(audioData: Float32Array): number {
  if (audioData.length === 0) return 0;
  
  let sum = 0;
  for (let i = 0; i < audioData.length; i++) {
    sum += audioData[i] * audioData[i];
  }
  
  const rms = Math.sqrt(sum / audioData.length);
  return Math.min(rms * 10, 1); // Scale and clamp to 0-1
}

/**
 * Detect if audio contains speech (simple voice activity detection)
 */
export function detectVoiceActivity(
  audioData: Float32Array,
  threshold = 0.02,
  minDuration = 100
): boolean {
  let consecutiveActive = 0;
  const samplesPerMs = 16; // Assuming 16kHz sample rate
  const minSamples = minDuration * samplesPerMs;
  
  for (let i = 0; i < audioData.length; i++) {
    if (Math.abs(audioData[i]) > threshold) {
      consecutiveActive++;
      if (consecutiveActive >= minSamples) {
        return true;
      }
    } else {
      consecutiveActive = 0;
    }
  }
  
  return false;
}

/**
 * Split audio into chunks for processing
 */
export function chunkAudioData(
  audioData: Float32Array,
  chunkSize: number,
  overlap = 0
): AudioChunk[] {
  const chunks: AudioChunk[] = [];
  const step = chunkSize - overlap;
  
  for (let i = 0; i < audioData.length; i += step) {
    const end = Math.min(i + chunkSize, audioData.length);
    const chunkData = audioData.slice(i, end);
    
    chunks.push({
      data: chunkData,
      timestamp: Date.now(),
      isLast: end >= audioData.length,
    });
  }
  
  return chunks;
}

/**
 * Merge audio chunks back together
 */
export function mergeAudioChunks(chunks: AudioChunk[]): Float32Array {
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.data.length, 0);
  const merged = new Float32Array(totalLength);
  
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk.data, offset);
    offset += chunk.data.length;
  }
  
  return merged;
}

/**
 * Convert Float32Array to WAV format
 */
export function audioToWav(
  audioData: Float32Array,
  sampleRate: number,
  numChannels = 1
): ArrayBuffer {
  const length = audioData.length;
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  
  // WAV header
  const writeString = (offset: number, string: string) => {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  };
  
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, length * 2, true);
  
  // Convert float samples to 16-bit PCM
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const sample = Math.max(-1, Math.min(1, audioData[i]));
    view.setInt16(offset, sample * 0x7FFF, true);
    offset += 2;
  }
  
  return buffer;
}

/**
 * Create audio URL from audio data for playback
 */
export function createAudioUrl(audioData: Float32Array, sampleRate: number): string {
  const wavBuffer = audioToWav(audioData, sampleRate);
  const blob = new Blob([wavBuffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

/**
 * Play audio data
 */
export async function playAudio(audioData: Float32Array, sampleRate: number): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const audioUrl = createAudioUrl(audioData, sampleRate);
      const audio = new Audio(audioUrl);
      
      audio.onended = () => {
        URL.revokeObjectURL(audioUrl);
        resolve();
      };
      
      audio.onerror = (error) => {
        URL.revokeObjectURL(audioUrl);
        reject(error);
      };
      
      audio.play();
    } catch (error) {
      reject(error);
    }
  });
}

/**
 * Get audio configuration from MediaStream
 */
export function getAudioConfig(stream: MediaStream): AudioConfig {
  const audioTrack = stream.getAudioTracks()[0];
  const settings = audioTrack.getSettings();
  
  return {
    sampleRate: settings.sampleRate || 44100,
    channels: settings.channelCount || 1,
    bitDepth: 16, // Standard for most browsers
  };
}
