import type { LanguageCode } from '../../../shared/types';
import { isLanguageCode } from '../../../shared/languages';
import { AppError } from '../lib/errors';
import type { SpeechResult, TranscribeOptions, TranscriptionResult, TranslationResult, VoiceProvider } from './types';

/**
 * Server-side adapter for Sarvam AI (https://docs.sarvam.ai). The API key never
 * leaves the server. Request/response shapes follow the official API reference:
 *   POST /speech-to-text  multipart: file, model=saaras:v4, mode, language_code, keyterms (JSON array) → { transcript, language_code, language_probability }
 *   POST /translate        JSON: input, source_language_code, target_language_code, model → { translated_text }
 *   POST /text-to-speech   JSON: text, language_code, model=bulbul:v4-flash, speaker → { audios: [base64] }
 * Auth header: api-subscription-key.
 */

export const SARVAM_STT_MODEL = 'saaras:v4';
export const SARVAM_TRANSLATE_MODEL = 'sarvam-translate:v1';
export const SARVAM_TTS_MODEL = 'bulbul:v4-flash';
export const SARVAM_TTS_FALLBACK_MODEL = 'bulbul:v3';
/** Documented default bulbul:v3 speaker. */
export const SARVAM_TTS_FALLBACK_SPEAKER = 'shubh';

/**
 * bulbul:v4-flash persona IDs, copied from Sarvam's voice catalogue
 * (docs.sarvam.ai → Text to Speech → Voices). Speaker IDs are model-specific.
 * The catalogue has no v4-flash personas for Malayalam or Odia, so those use
 * bulbul:v3 with its documented default speaker. Override with SARVAM_TTS_SPEAKERS
 * (JSON map of language code → speaker ID) after checking the catalogue.
 */
export const SARVAM_V4_FLASH_SPEAKERS: Partial<Record<LanguageCode, string>> = {
  'hi-IN': 'aayan_hi_conversational',
  'en-IN': 'shubh_en_narration',
  'ta-IN': 'gokul_ta_narration',
  'te-IN': 'kavitha_te_conversation',
  'kn-IN': 'chaitra_kn_conversation',
  'bn-IN': 'arnab_bn_conversation',
  'mr-IN': 'ishita_mr_conversational',
  'gu-IN': 'pooja_gu_customer',
  'pa-IN': 'anand_pa_conversation',
};

/**
 * Saaras v4 recognition modes we use (docs.sarvam.ai → Saaras):
 *   transcribe – text in the spoken language's script, with normalisation.
 *   codemix    – "English words in English and Indic words in native script", which keeps
 *                product names such as "leather jacket" or "XL" in Latin script for regional speech.
 */
export type SarvamSttMode = 'transcribe' | 'codemix';
export const SARVAM_STT_MODES: readonly SarvamSttMode[] = ['transcribe', 'codemix'];

/** Documented keyterm limits: "At most 50 keyterms", "up to 64 characters" each, saaras:v4 only. */
export const SARVAM_KEYTERM_MAX_COUNT = 50;
export const SARVAM_KEYTERM_MAX_CHARS = 64;

/**
 * English speech → transcribe. Any Indian language, or an unknown language, → codemix,
 * because shoppers mix English product names into regional speech. SARVAM_STT_MODE overrides.
 */
export function sttModeFor(language: LanguageCode | null, override?: string | null): SarvamSttMode {
  if (override && (SARVAM_STT_MODES as readonly string[]).includes(override)) return override as SarvamSttMode;
  return language === 'en-IN' ? 'transcribe' : 'codemix';
}

/** Trims, drops empty/over-long terms, de-duplicates case-insensitively and keeps the first 50. */
export function limitKeyterms(terms: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of terms) {
    const term = raw.replace(/\s+/g, ' ').trim();
    if (!term || term.length > SARVAM_KEYTERM_MAX_CHARS) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(term);
    if (out.length === SARVAM_KEYTERM_MAX_COUNT) break;
  }
  return out;
}

export const SARVAM_TRANSLATE_MAX_CHARS = 2000;
export const SARVAM_TTS_MAX_CHARS = 2500;

export interface SarvamOptions {
  apiKey: string | null;
  baseUrl: string;
  timeoutMs: number;
  speakerOverrides?: Partial<Record<LanguageCode, string>>;
  /** Optional STT mode override (transcribe | codemix); defaults to sttModeFor(). */
  sttMode?: string | null;
  fetchImpl?: typeof fetch;
}

function parseSpeakerOverrides(): Partial<Record<LanguageCode, string>> {
  const raw = process.env.SARVAM_TTS_SPEAKERS;
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).filter(([k, v]) => isLanguageCode(k) && typeof v === 'string' && /^[a-z0-9_]+$/.test(v)));
  } catch {
    console.warn('[sarvam] SARVAM_TTS_SPEAKERS is not valid JSON; ignoring');
    return {};
  }
}

export class SarvamProvider implements VoiceProvider {
  readonly name = 'sarvam' as const;
  private readonly fetchImpl: typeof fetch;
  private readonly speakers: Partial<Record<LanguageCode, string>>;

  constructor(private readonly options: SarvamOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.speakers = { ...SARVAM_V4_FLASH_SPEAKERS, ...(options.speakerOverrides ?? parseSpeakerOverrides()) };
  }

  isConfigured(): boolean {
    return !!this.options.apiKey;
  }

  private requireKey(): string {
    if (!this.options.apiKey) throw new AppError('PROVIDER_NOT_CONFIGURED', 'Sarvam API is not configured (SARVAM_API_KEY is missing)');
    return this.options.apiKey;
  }

  private async call<T>(path: string, init: { body: BodyInit; json: boolean }): Promise<T> {
    const key = this.requireKey();
    const headers: Record<string, string> = { 'api-subscription-key': key };
    if (init.json) headers['content-type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.options.baseUrl}${path}`, {
        method: 'POST',
        headers,
        body: init.body,
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (err) {
      const reason = err instanceof Error && err.name === 'TimeoutError' ? 'timed out' : 'could not be reached';
      throw new AppError('PROVIDER_ERROR', `Sarvam ${path} ${reason}`);
    }
    const text = await res.text();
    let body: unknown = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
    if (!res.ok) {
      const raw = (body as { error?: { message?: string } } | null)?.error?.message ?? `HTTP ${res.status}`;
      const message = key.length >= 6 ? raw.split(key).join('[redacted]') : raw;
      throw new AppError(res.status === 429 ? 'RATE_LIMITED' : 'PROVIDER_ERROR', `Sarvam ${path} failed: ${message}`, { status: res.status });
    }
    return body as T;
  }

  async transcribe(audio: Buffer, mimeType: string, language: LanguageCode | null, options: TranscribeOptions = {}): Promise<TranscriptionResult> {
    const form = new FormData();
    const ext = mimeType.includes('webm') ? 'webm' : mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : mimeType.includes('wav') ? 'wav' : 'webm';
    form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType }), `recording.${ext}`);
    form.append('model', SARVAM_STT_MODEL);
    const mode = sttModeFor(language, this.options.sttMode ?? process.env.SARVAM_STT_MODE ?? null);
    form.append('mode', mode);
    // A known speaker language is sent as-is; "unknown" asks Saaras to detect it.
    form.append('language_code', language ?? 'unknown');
    const keyterms = limitKeyterms(options.keyterms ?? []);
    if (keyterms.length) form.append('keyterms', JSON.stringify(keyterms));
    const body = await this.call<{ transcript: string; language_code: string | null; language_probability?: number }>('/speech-to-text', { body: form, json: false });
    return {
      transcript: (body.transcript ?? '').trim(),
      languageCode: isLanguageCode(body.language_code) ? body.language_code : null,
      languageProbability: typeof body.language_probability === 'number' ? body.language_probability : null,
      provider: this.name,
      mode,
      keytermCount: keyterms.length,
    };
  }

  async translate(text: string, source: LanguageCode, target: LanguageCode): Promise<TranslationResult> {
    if (source === target) return { status: 'same-language', text, provider: this.name };
    if (text.length > SARVAM_TRANSLATE_MAX_CHARS) throw new AppError('VALIDATION_ERROR', `Text longer than ${SARVAM_TRANSLATE_MAX_CHARS} characters`);
    const body = await this.call<{ translated_text: string }>('/translate', {
      json: true,
      body: JSON.stringify({ input: text, source_language_code: source, target_language_code: target, model: SARVAM_TRANSLATE_MODEL, mode: 'formal' }),
    });
    if (!body?.translated_text) return { status: 'error', text: null, provider: this.name, note: 'Sarvam returned no translation' };
    return { status: 'translated', text: body.translated_text, provider: this.name };
  }

  speakerFor(language: LanguageCode): { model: string; speaker: string } {
    const speaker = this.speakers[language];
    if (speaker) return { model: SARVAM_TTS_MODEL, speaker };
    return { model: SARVAM_TTS_FALLBACK_MODEL, speaker: SARVAM_TTS_FALLBACK_SPEAKER };
  }

  async synthesize(text: string, language: LanguageCode): Promise<SpeechResult> {
    if (text.length > SARVAM_TTS_MAX_CHARS) throw new AppError('VALIDATION_ERROR', `Text longer than ${SARVAM_TTS_MAX_CHARS} characters`);
    const { model, speaker } = this.speakerFor(language);
    const body = await this.call<{ audios: string[] }>('/text-to-speech', {
      json: true,
      body: JSON.stringify({ text, language_code: language, model, speaker, output_audio_codec: 'wav' }),
    });
    if (!Array.isArray(body?.audios) || body.audios.length === 0) throw new AppError('PROVIDER_ERROR', 'Sarvam returned no audio');
    return { audios: body.audios, mimeType: 'audio/wav', provider: this.name, model, speaker };
  }
}
