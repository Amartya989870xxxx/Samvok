import type { LanguageCode } from '../../../shared/types';
import { getLanguage } from '../../../shared/languages';
import type { Availability, CaptureHandlers, SpeakOutcome, SpeechCapture, SpeechInputProvider, SpeechOutputProvider } from './types';

// --- Minimal Web Speech API typings (not part of TypeScript's DOM lib) ---
interface SRAlternative { transcript: string; confidence: number }
interface SRResult { isFinal: boolean; length: number; [i: number]: SRAlternative }
interface SREvent { resultIndex: number; results: { length: number; [i: number]: SRResult } }
interface SRErrorEvent { error: string; message?: string }
interface SpeechRecognitionLike {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: SRErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type SRConstructor = new () => SpeechRecognitionLike;

function recognitionCtor(): SRConstructor | null {
  const w = window as unknown as { SpeechRecognition?: SRConstructor; webkitSpeechRecognition?: SRConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERROR_TEXT: Record<string, string> = {
  'not-allowed': 'Microphone permission was denied.',
  'service-not-allowed': 'Speech recognition is blocked in this browser.',
  'no-speech': 'No speech was heard. Please try again.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs a network connection in this browser.',
  'language-not-supported': 'This browser cannot recognise speech in this language.',
  aborted: '',
};

/**
 * Web Speech API speech recognition. Availability is checked honestly; when the
 * browser lacks the API the UI offers the typed-text fallback instead.
 */
export class BrowserSpeechInput implements SpeechInputProvider {
  readonly name = 'browser' as const;
  readonly label = 'Browser speech recognition';

  availability(_language: LanguageCode): Availability {
    if (!recognitionCtor()) return { ok: false, reason: 'This browser does not support speech recognition. Please type instead, or use Chrome/Edge.' };
    if (!window.isSecureContext) return { ok: false, reason: 'Speech recognition needs HTTPS or localhost.' };
    return { ok: true };
  }

  start(language: LanguageCode, handlers: CaptureHandlers, maxSeconds: number): SpeechCapture {
    const Ctor = recognitionCtor();
    if (!Ctor) { handlers.onError(this.availability(language).reason!); handlers.onEnd(); return { stop() {}, cancel() {} }; }
    const rec = new Ctor();
    rec.lang = getLanguage(language).browserTag;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let finalText = '';
    let interim = '';
    // Lowest confidence across final segments; browsers that report none give 0 (= unknown).
    let confidence: number | undefined;
    let cancelled = false;
    let errored = false;

    rec.onresult = (e) => {
      interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        if (r.isFinal) {
          finalText += r[0]!.transcript;
          const c = r[0]!.confidence;
          if (typeof c === 'number' && c > 0) confidence = confidence === undefined ? c : Math.min(confidence, c);
        }
        else interim += r[0]!.transcript;
      }
      handlers.onInterim?.((finalText + ' ' + interim).trim());
    };
    rec.onerror = (e) => {
      errored = e.error !== 'aborted' && e.error !== 'no-speech';
      const msg = ERROR_TEXT[e.error] ?? `Speech recognition error: ${e.error}`;
      if (msg) handlers.onError(msg);
    };
    rec.onend = () => {
      clearTimeout(limit);
      const text = (finalText + ' ' + interim).trim();
      if (!cancelled && !errored && text) handlers.onFinal({ text, language, confidence });
      else if (!cancelled && !errored && !text) handlers.onError('Nothing was recognised. Please try again or type instead.');
      handlers.onEnd();
    };
    const limit = setTimeout(() => rec.stop(), maxSeconds * 1000);
    try { rec.start(); } catch (err) { handlers.onError(err instanceof Error ? err.message : 'Could not start recognition'); handlers.onEnd(); }
    return {
      stop: () => rec.stop(),
      cancel: () => { cancelled = true; rec.abort(); },
    };
  }
}

/** Resolves installed voices (they load asynchronously in Chrome). */
function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!('speechSynthesis' in window)) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}

function pickVoice(voices: SpeechSynthesisVoice[], language: LanguageCode): SpeechSynthesisVoice | null {
  const tag = getLanguage(language).browserTag.toLowerCase();
  const base = tag.split('-')[0]!;
  const norm = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace('_', '-');
  return voices.find((v) => norm(v) === tag) ?? voices.find((v) => norm(v).split('-')[0] === base) ?? null;
}

/** speechSynthesis output. Only speaks when a voice for the language is actually installed. */
export class BrowserSpeechOutput implements SpeechOutputProvider {
  readonly name = 'browser' as const;

  async availability(language: LanguageCode): Promise<Availability> {
    if (!('speechSynthesis' in window)) return { ok: false, reason: 'This browser cannot speak aloud.' };
    const voice = pickVoice(await loadVoices(), language);
    return voice ? { ok: true } : { ok: false, reason: `No ${getLanguage(language).name} voice is installed on this device.` };
  }

  async speak(text: string, language: LanguageCode): Promise<SpeakOutcome> {
    const avail = await this.availability(language);
    if (!avail.ok) return { ok: false, provider: 'none', reason: avail.reason };
    const voice = pickVoice(await loadVoices(), language)!;
    speechSynthesis.cancel();
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = 0.95;
      u.onend = () => resolve({ ok: true, provider: 'browser' });
      u.onerror = (e) => resolve({
        ok: e.error === 'interrupted' || e.error === 'canceled',
        provider: 'browser',
        reason: e.error === 'not-allowed' ? 'the browser blocked audio until you interact with the page – tap Play' : `speech synthesis failed (${e.error})`,
      });
      speechSynthesis.speak(u);
    });
  }

  cancel() { if ('speechSynthesis' in window) speechSynthesis.cancel(); }
}
