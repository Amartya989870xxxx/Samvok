import type { LanguageCode, VoiceStatus } from '../../../shared/types';
import type { AuthAs } from '../lib/api';
import { BrowserSpeechInput, BrowserSpeechOutput } from './browserProvider';
import { SarvamSpeechInput, SarvamSpeechOutput } from './sarvamClient';
import type { SpeakOutcome, SpeechInputProvider } from './types';

export * from './types';

/** Prefers Sarvam (server) when configured, otherwise the browser's Web Speech API. */
export function chooseInput(status: VoiceStatus | null, as: AuthAs): SpeechInputProvider {
  if (status?.sarvamConfigured) {
    const sarvam = new SarvamSpeechInput(as);
    if (sarvam.availability().ok) return sarvam;
  }
  return new BrowserSpeechInput();
}

const browserOut = new BrowserSpeechOutput();
const sarvamOut = { customer: new SarvamSpeechOutput('customer'), staff: new SarvamSpeechOutput('staff'), sam: new SarvamSpeechOutput('sam') };

/** Speak via Sarvam when configured (falling back to an installed browser voice); never claims success otherwise. */
export async function speak(text: string, language: LanguageCode, status: VoiceStatus | null, as: 'customer' | 'staff' | 'sam'): Promise<SpeakOutcome> {
  stopSpeaking();
  if (status?.sarvamConfigured) {
    const r = await sarvamOut[as].speak(text, language);
    if (r.ok) return r;
    const fallback = await browserOut.speak(text, language);
    return fallback.ok ? fallback : { ok: false, provider: 'none', reason: `${r.reason ?? 'Sarvam failed'}. ${fallback.reason ?? ''}`.trim() };
  }
  return browserOut.speak(text, language);
}

export function stopSpeaking() {
  browserOut.cancel();
  sarvamOut.customer.cancel();
  sarvamOut.staff.cancel();
  sarvamOut.sam.cancel();
}
