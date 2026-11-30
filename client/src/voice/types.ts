import type { LanguageCode } from '../../../shared/types';

/** Client-side half of the common voice-provider contract. */

export interface Availability { ok: boolean; reason?: string }

export interface CaptureHandlers {
  onInterim?(text: string): void;
  /** `confidence` is the recogniser's 0–1 score when it reports one. */
  onFinal(result: { text: string; language: LanguageCode | null; confidence?: number }): void;
  onError(message: string): void;
  onEnd(): void;
}

export interface SpeechCapture {
  /** Stop listening and process what was heard. */
  stop(): void;
  /** Abort without producing a result. */
  cancel(): void;
}

export interface SpeechInputProvider {
  readonly name: 'browser' | 'sarvam';
  readonly label: string;
  availability(language: LanguageCode): Availability;
  start(language: LanguageCode, handlers: CaptureHandlers, maxSeconds: number): SpeechCapture;
}

export interface SpeakOutcome { ok: boolean; provider: 'browser' | 'sarvam' | 'none'; reason?: string }

export interface SpeechOutputProvider {
  readonly name: 'browser' | 'sarvam';
  availability(language: LanguageCode): Promise<Availability>;
  speak(text: string, language: LanguageCode): Promise<SpeakOutcome>;
  cancel(): void;
}
