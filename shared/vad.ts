/**
 * Small energy-based voice activity detector, pure so it can be unit-tested.
 * The browser feeds it RMS levels of the microphone signal (0–1) every ~50 ms.
 *
 * - end-of-speech: after speech was heard, `silenceMs` of quiet → stop recording
 *   automatically, so the shopper need not time the button.
 * - no-speech: nothing above the absolute floor for `noSpeechMs` (muted or dead
 *   microphone) → stop without uploading.
 * The speech threshold adapts to background noise measured in the first
 * `calibrationMs`, capped so someone who starts talking immediately is not
 * mistaken for noise. It is a heuristic, not a speech model.
 */
export interface VadOptions {
  silenceMs: number;
  minSpeechMs: number;
  noSpeechMs: number;
  calibrationMs: number;
  /** Absolute RMS below which the signal is treated as silence. */
  minThreshold: number;
  /** Speech must be this many times louder than the measured noise floor. */
  noiseMultiplier: number;
  /** Upper bound for the measured noise floor. */
  maxNoiseFloor: number;
}

export const DEFAULT_VAD: VadOptions = {
  silenceMs: 1300, minSpeechMs: 150, noSpeechMs: 6000, calibrationMs: 300,
  minThreshold: 0.01, noiseMultiplier: 3, maxNoiseFloor: 0.02,
};

export type VadEvent = 'none' | 'speech-start' | 'end-of-speech' | 'no-speech';

export class VoiceActivityDetector {
  private readonly o: VadOptions;
  private startedAt: number | null = null;
  private noiseSum = 0;
  private noiseCount = 0;
  private noiseFloor = 0;
  private candidateStart: number | null = null;
  private lastVoiceAt = 0;
  private speaking = false;
  private anySignal = false;
  private finished = false;
  heardSpeech = false;

  constructor(options: Partial<VadOptions> = {}) {
    this.o = { ...DEFAULT_VAD, ...options };
  }

  get threshold(): number {
    return Math.max(this.o.minThreshold, Math.min(this.noiseFloor, this.o.maxNoiseFloor) * this.o.noiseMultiplier);
  }

  push(rms: number, now: number): VadEvent {
    if (this.finished) return 'none';
    if (this.startedAt === null) this.startedAt = now;
    if (rms >= this.o.minThreshold) this.anySignal = true;

    if (now - this.startedAt < this.o.calibrationMs) {
      this.noiseSum += rms; this.noiseCount += 1;
      this.noiseFloor = this.noiseSum / this.noiseCount;
      return 'none';
    }

    if (rms >= this.threshold) {
      this.lastVoiceAt = now;
      if (this.candidateStart === null) this.candidateStart = now;
      if (!this.speaking && now - this.candidateStart >= this.o.minSpeechMs) {
        this.speaking = true;
        this.heardSpeech = true;
        return 'speech-start';
      }
      return 'none';
    }

    if (!this.speaking) {
      this.candidateStart = null;
      this.noiseFloor = this.noiseFloor * 0.95 + rms * 0.05; // follow slow changes in background noise
      if (!this.anySignal && now - this.startedAt >= this.o.noSpeechMs) { this.finished = true; return 'no-speech'; }
      return 'none';
    }
    if (now - this.lastVoiceAt >= this.o.silenceMs) { this.finished = true; return 'end-of-speech'; }
    return 'none';
  }

  /** True when the microphone produced nothing above the absolute floor at all. */
  get silentThroughout(): boolean {
    return !this.anySignal;
  }
}

export function rms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / Math.max(1, samples.length));
}
