import type { LanguageCode, ProviderCallResult, ProviderHealth, VoiceStatus } from '../../../shared/types';
import { AppError } from '../lib/errors';
import { DemoPhrasebookProvider } from './demoProvider';
import { PHRASEBOOK } from './phrasebook';
import type { SarvamProvider } from './sarvamProvider';
import type { LanguageIdentification, SpeechResult, TranscribeOptions, TranscriptionResult, TranslationResult } from './types';

export const MAX_RECORDING_SECONDS = 15;

export interface VoiceServiceOptions {
  /**
   * TEST FIXTURE ONLY: lets automated tests translate scripted phrases without Sarvam.
   * Never enabled in production, so no phrasebook output can pose as real translation.
   */
  testPhrasebook?: boolean;
}

type Capability = keyof VoiceStatus['sarvamLastCalls'];

/** Health from the outcomes of real calls only. */
export function healthFrom(configured: boolean, calls: (ProviderCallResult | null)[]): ProviderHealth {
  if (!configured) return 'not_configured';
  const made = calls.filter((c): c is ProviderCallResult => !!c);
  if (made.length === 0) return 'unverified';
  if (made.every((c) => c.ok)) return 'healthy';
  if (made.every((c) => !c.ok)) return 'unavailable';
  return 'degraded';
}

/**
 * Voice capabilities:
 *   speech-to-text  Sarvam Saaras (server) — otherwise the browser's own recognition on the client, or typing
 *   translation     Sarvam Translate — otherwise unavailable (reported honestly, never guessed)
 *   text-to-speech  Sarvam Bulbul — otherwise an installed browser voice on the client, or text only
 */
export class VoiceService {
  private readonly demo: DemoPhrasebookProvider | null;
  private readonly lastCalls: VoiceStatus['sarvamLastCalls'] = { speechToText: null, translation: null, textToSpeech: null };

  constructor(private readonly sarvam: SarvamProvider, options: VoiceServiceOptions = {}) {
    this.demo = options.testPhrasebook ? new DemoPhrasebookProvider() : null;
  }

  get sarvamConfigured(): boolean {
    return this.sarvam.isConfigured();
  }

  /** Records the real outcome of a Sarvam call so status never claims more than happened. */
  private async track<T>(kind: Capability, call: () => Promise<T>): Promise<T> {
    try {
      const result = await call();
      this.lastCalls[kind] = { ok: true, at: new Date().toISOString() };
      return result;
    } catch (err) {
      this.lastCalls[kind] = { ok: false, at: new Date().toISOString(), error: err instanceof Error ? err.message : 'failed' };
      throw err;
    }
  }

  status(): VoiceStatus {
    const on = this.sarvamConfigured;
    const health = healthFrom(on, Object.values(this.lastCalls));
    const unavailable = 'Voice service unavailable: Sarvam is not configured on the server.';
    const calls = this.lastCalls;
    const describe = (kind: Capability, label: string) => {
      const c = calls[kind];
      if (!c) return `${label} (configured, not yet verified)`;
      return c.ok ? `${label} (last call succeeded)` : `${label} (last call failed: ${c.error})`;
    };
    return {
      sarvamConfigured: on,
      mode: on ? 'sarvam' : 'unavailable',
      health,
      speechToText: on
        ? { provider: 'sarvam', available: calls.speechToText?.ok !== false, message: describe('speechToText', 'Sarvam Saaras v4 speech-to-text') }
        : { provider: 'browser', available: false, message: `${unavailable} This device’s own speech recognition is used where supported; typing always works.` },
      translation: on
        ? { provider: 'sarvam', available: calls.translation?.ok !== false, message: describe('translation', 'Sarvam Translate') }
        : this.demo
          ? { provider: 'demo-phrasebook', available: true, message: 'Test phrasebook (automated tests only).' }
          : { provider: 'none', available: false, message: `${unavailable} Messages in another language are shown untranslated.` },
      textToSpeech: on
        ? { provider: 'sarvam', available: calls.textToSpeech?.ok !== false, message: describe('textToSpeech', 'Sarvam Bulbul v4 Flash text-to-speech') }
        : { provider: 'browser', available: false, message: `${unavailable} Replies are spoken only if this device has a voice for the language.` },
      maxRecordingSeconds: MAX_RECORDING_SECONDS,
      demoPhrases: this.demo ? PHRASEBOOK.map((p) => ({ id: p.id, speaker: p.speaker, texts: p.texts })) : [],
      sarvamLastCalls: { ...this.lastCalls },
    };
  }

  async transcribe(audio: Buffer, mimeType: string, language: LanguageCode | null, options: TranscribeOptions = {}): Promise<TranscriptionResult> {
    if (!this.sarvamConfigured) {
      throw new AppError('PROVIDER_NOT_CONFIGURED', 'Server speech-to-text needs SARVAM_API_KEY. Use browser speech recognition or type instead.');
    }
    return this.track('speechToText', () => this.sarvam.transcribe(audio, mimeType, language, options));
  }

  async translate(text: string, source: LanguageCode, target: LanguageCode): Promise<TranslationResult> {
    if (source === target) return { status: 'same-language', text, provider: 'none' };
    if (this.sarvamConfigured) {
      try {
        return await this.track('translation', () => this.sarvam.translate(text, source, target));
      } catch (err) {
        return { status: 'error', text: null, provider: 'sarvam', note: `Translation failed: ${err instanceof Error ? err.message : 'Sarvam error'}` };
      }
    }
    if (this.demo) return this.demo.translate(text, source, target);
    return { status: 'unsupported', text: null, provider: 'none', note: 'Translation unavailable: Sarvam is not configured.' };
  }

  async synthesize(text: string, language: LanguageCode): Promise<SpeechResult> {
    if (!this.sarvamConfigured) {
      throw new AppError('PROVIDER_NOT_CONFIGURED', 'Server text-to-speech needs SARVAM_API_KEY. The browser voice will be used if one is installed.');
    }
    return this.track('textToSpeech', () => this.sarvam.synthesize(text, language));
  }

  identify(text: string): Promise<LanguageIdentification> {
    return new DemoPhrasebookProvider().identify(text); // script-based language ID (no phrasebook involved)
  }

  /**
   * Real minimal checks: translate a short phrase, speak it, and transcribe that audio.
   * Results feed status/health. Never logs keys.
   */
  async verify(): Promise<VoiceStatus> {
    if (!this.sarvamConfigured) return this.status();
    await this.translate('Welcome to the shop', 'en-IN', 'hi-IN');
    try {
      const speech = await this.synthesize('Do you have this shirt in size L?', 'en-IN');
      await this.transcribe(Buffer.from(speech.audios.join(''), 'base64'), speech.mimeType, 'en-IN', { keyterms: ['shirt', 'size L'] });
    } catch { /* outcome already recorded */ }
    return this.status();
  }
}
