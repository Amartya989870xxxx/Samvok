import type { LanguageCode } from '../../../shared/types';
import { identifyLanguageByScript } from '../../../shared/languages';
import { findPhrase } from './phrasebook';
import type { LanguageIdentification, TranslationResult, VoiceProvider } from './types';

/**
 * Deterministic demo provider. Translates ONLY phrasebook entries and identifies
 * language by Unicode script. It has no speech recognition or synthesis: those
 * come from the browser (client side) or Sarvam (server side).
 */
export class DemoPhrasebookProvider implements VoiceProvider {
  readonly name = 'demo-phrasebook' as const;

  isConfigured(): boolean {
    return true;
  }

  async translate(text: string, source: LanguageCode, target: LanguageCode): Promise<TranslationResult> {
    if (source === target) return { status: 'same-language', text, provider: this.name };
    const phrase = findPhrase(text, source);
    const translated = phrase?.texts[target];
    if (!phrase || !translated) {
      return {
        status: 'unsupported',
        text: null,
        provider: this.name,
        note: phrase
          ? `Demo mode has no ${target} version of this phrase.`
          : 'Demo mode only translates the scripted demo phrases. Configure Sarvam for open translation.',
      };
    }
    return { status: 'translated', text: translated, provider: this.name, note: `Demo phrasebook (${phrase.id})` };
  }

  async identify(text: string): Promise<LanguageIdentification> {
    const guess = identifyLanguageByScript(text);
    return {
      ...guess,
      provider: this.name,
      note: guess.candidates.length > 1
        ? `Script is ${guess.script}; several languages use it, so the exact language cannot be determined from text alone.`
        : 'Identified from the writing system (script) only.',
    };
  }
}
