import type { LanguageCode, ProviderName } from '../../../shared/types';

/**
 * Common voice-provider contract. A provider implements whichever capabilities
 * it genuinely supports; the VoiceService never fakes a missing capability.
 */

export interface TranscriptionResult {
  transcript: string;
  languageCode: LanguageCode | null;
  languageProbability: number | null;
  provider: ProviderName;
  /** Recognition mode that was requested (Sarvam: transcribe or codemix). */
  mode?: string;
  /** How many catalogue keyterms were sent to bias recognition. */
  keytermCount?: number;
}

export interface TranscribeOptions {
  /** Domain terms (product names, colours, sizes) to bias recognition. Providers apply their own limits. */
  keyterms?: string[];
}

export type TranslationStatus = 'translated' | 'same-language' | 'unsupported' | 'error';

export interface TranslationResult {
  status: TranslationStatus;
  text: string | null;
  provider: ProviderName;
  note?: string;
}

export interface SpeechResult {
  /** Base64 audio segments, played in order. */
  audios: string[];
  mimeType: string;
  provider: ProviderName;
  model: string;
  speaker: string;
}

export interface LanguageIdentification {
  candidates: LanguageCode[];
  script: string | null;
  confidence: number;
  provider: ProviderName;
  note: string;
}

export interface SpeechRecognizer {
  transcribe(audio: Buffer, mimeType: string, language: LanguageCode | null, options?: TranscribeOptions): Promise<TranscriptionResult>;
}

export interface Translator {
  translate(text: string, source: LanguageCode, target: LanguageCode): Promise<TranslationResult>;
}

export interface SpeechSynthesizer {
  synthesize(text: string, language: LanguageCode): Promise<SpeechResult>;
}

export interface LanguageIdentifier {
  identify(text: string): Promise<LanguageIdentification>;
}

export interface VoiceProvider extends Partial<SpeechRecognizer & Translator & SpeechSynthesizer & LanguageIdentifier> {
  readonly name: ProviderName;
  isConfigured(): boolean;
}
