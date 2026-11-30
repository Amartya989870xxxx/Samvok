import { describe, expect, it, vi } from 'vitest';
import { DemoPhrasebookProvider } from '../src/voice/demoProvider';
import { findPhrase, PHRASEBOOK } from '../src/voice/phrasebook';
import { SARVAM_KEYTERM_MAX_CHARS, SARVAM_KEYTERM_MAX_COUNT, sttModeFor } from '../src/voice/sarvamProvider';
import { SarvamProvider } from '../src/voice/sarvamProvider';
import { VoiceService } from '../src/voice/voiceService';
import { identifyLanguageByScript } from '../../shared/languages';

describe('demo phrasebook', () => {
  const demo = new DemoPhrasebookProvider();

  it('translates scripted phrases between Tamil, Hindi and English', async () => {
    expect(await demo.translate('உங்களிடம் நீல சட்டை இருக்கிறதா?', 'ta-IN', 'hi-IN')).toMatchObject({ status: 'translated', text: 'क्या आपके पास नीली शर्ट है?' });
    expect(await demo.translate('कृपया काउंटर पर भुगतान कीजिए।', 'hi-IN', 'ta-IN')).toMatchObject({ status: 'translated', text: 'தயவுசெய்து கவுண்டரில் பணம் செலுத்துங்கள்.' });
  });

  it('tolerates punctuation and case differences and listed variants only', async () => {
    expect((await demo.translate('do you have BLUE shirts', 'en-IN', 'ta-IN')).status).toBe('translated');
    expect((await demo.translate('எனக்கு எல் அளவில் இரண்டு நீல சட்டைகள் வேண்டும்', 'ta-IN', 'en-IN')).text).toBe('I want two blue shirts in size L.');
  });

  it('never fabricates a translation for unknown phrases', async () => {
    const r = await demo.translate('Do you have red shirts?', 'en-IN', 'hi-IN');
    expect(r).toMatchObject({ status: 'unsupported', text: null });
    expect(r.note).toMatch(/only translates the scripted demo phrases/);
    expect((await demo.translate('নীল শার্ট আছে?', 'bn-IN', 'hi-IN')).status).toBe('unsupported');
  });

  it('every phrase has English, Hindi and Tamil text and unique variants', () => {
    const seen = new Set<string>();
    for (const p of PHRASEBOOK) {
      expect(p.texts['en-IN'] && p.texts['hi-IN'] && p.texts['ta-IN']).toBeTruthy();
      for (const lang of ['en-IN', 'hi-IN', 'ta-IN'] as const) {
        for (const form of [p.texts[lang]!, ...(p.variants?.[lang] ?? [])]) {
          expect(findPhrase(form, lang)?.id).toBe(p.id);
          const k = `${lang}:${form.toLowerCase()}`;
          expect(seen.has(k)).toBe(false);
          seen.add(k);
        }
      }
    }
  });
});

describe('language identification', () => {
  it('detects script and reports all candidate languages for shared scripts', () => {
    expect(identifyLanguageByScript('வணக்கம்')).toMatchObject({ script: 'Tamil', candidates: ['ta-IN'] });
    expect(identifyLanguageByScript('नमस्ते').candidates).toEqual(['hi-IN', 'mr-IN']);
    expect(identifyLanguageByScript('123').candidates).toEqual([]);
  });
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('Sarvam provider', () => {
  it('reports not configured without a key and never calls the network', async () => {
    const fetchImpl = vi.fn();
    const sarvam = new SarvamProvider({ apiKey: null, baseUrl: 'http://x', timeoutMs: 100, fetchImpl, speakerOverrides: {} });
    const voice = new VoiceService(sarvam);
    expect(voice.status()).toMatchObject({ sarvamConfigured: false, mode: 'unavailable', health: 'not_configured', demoPhrases: [] });
    expect(voice.status().translation).toMatchObject({ provider: 'none', available: false, message: expect.stringMatching(/^Voice service unavailable/) });
    await expect(voice.synthesize('hi', 'hi-IN')).rejects.toMatchObject({ code: 'PROVIDER_NOT_CONFIGURED' });
    await expect(voice.transcribe(Buffer.from('x'), 'audio/webm', null)).rejects.toMatchObject({ code: 'PROVIDER_NOT_CONFIGURED' });
    // Production never falls back to the scripted phrasebook: no fabricated translations.
    expect(await voice.translate('Do you have blue shirts?', 'en-IN', 'hi-IN')).toMatchObject({ status: 'unsupported', text: null, provider: 'none' });
    expect(fetchImpl).not.toHaveBeenCalled();
    // The phrasebook exists only as an explicit test fixture.
    expect((await new VoiceService(sarvam, { testPhrasebook: true }).translate('Do you have blue shirts?', 'en-IN', 'hi-IN')).provider).toBe('demo-phrasebook');
  });

  it('sends the documented request shapes', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init! });
      if (String(url).endsWith('/translate')) return jsonResponse({ request_id: 'r1', translated_text: 'नमस्ते', source_language_code: 'en-IN' });
      if (String(url).endsWith('/text-to-speech')) return jsonResponse({ request_id: 'r2', audios: ['UklGRg=='] });
      return jsonResponse({ request_id: 'r3', transcript: ' வணக்கம் ', language_code: 'ta-IN', language_probability: 0.97 });
    }) as unknown as typeof fetch;
    const sarvam = new SarvamProvider({ apiKey: 'test-key', baseUrl: 'http://sarvam.test', timeoutMs: 1000, fetchImpl, speakerOverrides: {} });

    expect(await sarvam.translate('Hello', 'en-IN', 'hi-IN')).toMatchObject({ status: 'translated', text: 'नमस्ते' });
    const t = calls[0]!;
    expect(t.url).toBe('http://sarvam.test/translate');
    expect((t.init.headers as Record<string, string>)['api-subscription-key']).toBe('test-key');
    expect(JSON.parse(t.init.body as string)).toEqual({ input: 'Hello', source_language_code: 'en-IN', target_language_code: 'hi-IN', model: 'sarvam-translate:v1', mode: 'formal' });

    expect(await sarvam.synthesize('வணக்கம்', 'ta-IN')).toMatchObject({ audios: ['UklGRg=='], mimeType: 'audio/wav', model: 'bulbul:v4-flash', speaker: 'gokul_ta_narration' });
    expect(JSON.parse(calls[1]!.init.body as string)).toMatchObject({ text: 'வணக்கம்', language_code: 'ta-IN', model: 'bulbul:v4-flash', speaker: 'gokul_ta_narration' });

    // Malayalam has no documented v4-flash persona → falls back to bulbul:v3 default speaker
    await sarvam.synthesize('നമസ്കാരം', 'ml-IN');
    expect(JSON.parse(calls[2]!.init.body as string)).toMatchObject({ model: 'bulbul:v3', speaker: 'shubh' });

    const stt = await sarvam.transcribe(Buffer.from([1, 2, 3]), 'audio/webm', null);
    expect(stt).toEqual({ transcript: 'வணக்கம்', languageCode: 'ta-IN', languageProbability: 0.97, provider: 'sarvam', mode: 'codemix', keytermCount: 0 });
    const form = calls[3]!.init.body as FormData;
    expect(calls[3]!.url).toBe('http://sarvam.test/speech-to-text');
    expect(form.get('model')).toBe('saaras:v4');
    // Unknown language → Saaras auto-detects; codemix keeps English product words in Latin script.
    expect(form.get('mode')).toBe('codemix');
    expect(form.get('language_code')).toBe('unknown');
    expect(form.get('keyterms')).toBeNull(); // not sent when empty
    expect(form.get('file')).toBeInstanceOf(Blob);
  });

  it('uses the speaker language, picks transcribe/codemix, and sends keyterms as one JSON array within the documented limits', async () => {
    const forms: FormData[] = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      forms.push(init!.body as FormData);
      return jsonResponse({ request_id: 'r', transcript: 'leather jacket', language_code: 'en-IN', language_probability: null });
    }) as unknown as typeof fetch;
    const sarvam = new SarvamProvider({ apiKey: 'k', baseUrl: 'http://s', timeoutMs: 1000, fetchImpl, speakerOverrides: {} });
    const many = Array.from({ length: 80 }, (_, i) => `term ${i}`);
    const r = await sarvam.transcribe(Buffer.from([1]), 'audio/webm', 'en-IN', { keyterms: ['Leather', 'leather ', '', 'x'.repeat(65), 'XL', ...many] });
    expect(forms[0]!.get('mode')).toBe('transcribe');
    expect(forms[0]!.get('language_code')).toBe('en-IN');
    const terms = JSON.parse(forms[0]!.get('keyterms') as string) as string[];
    expect(terms.length).toBe(SARVAM_KEYTERM_MAX_COUNT);
    expect(terms.slice(0, 3)).toEqual(['Leather', 'XL', 'term 0']); // trimmed, de-duplicated, over-long dropped
    expect(terms.every((t) => t.length <= SARVAM_KEYTERM_MAX_CHARS)).toBe(true);
    expect(r).toMatchObject({ mode: 'transcribe', keytermCount: 50 });

    await sarvam.transcribe(Buffer.from([1]), 'audio/webm', 'ta-IN');
    expect(forms[1]!.get('mode')).toBe('codemix');
    expect(forms[1]!.get('language_code')).toBe('ta-IN');

    const forced = new SarvamProvider({ apiKey: 'k', baseUrl: 'http://s', timeoutMs: 1000, fetchImpl, speakerOverrides: {}, sttMode: 'transcribe' });
    await forced.transcribe(Buffer.from([1]), 'audio/webm', 'hi-IN');
    expect(forms[2]!.get('mode')).toBe('transcribe');
    expect(sttModeFor('hi-IN', 'nonsense')).toBe('codemix'); // invalid override ignored
  });

  it('surfaces Sarvam errors honestly, reports unhealthy status, and never shows the key', async () => {
    const secret = 'sk_live_abcdef123456';
    const fetchImpl = vi.fn(async () => jsonResponse({ error: { message: `Invalid API key ${secret}`, code: 'invalid_api_key_error' } }, 403)) as unknown as typeof fetch;
    const sarvam = new SarvamProvider({ apiKey: secret, baseUrl: 'http://s', timeoutMs: 1000, fetchImpl, speakerOverrides: {} });
    await expect(sarvam.synthesize('hello', 'en-IN')).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringMatching(/Invalid API key \[redacted\]/) });
    const voice = new VoiceService(sarvam);
    expect(voice.status().health).toBe('unverified'); // configured but never called: not "connected"
    const r = await voice.translate('Do you have blue shirts?', 'en-IN', 'hi-IN');
    expect(r).toMatchObject({ status: 'error', text: null, provider: 'sarvam' }); // no phrasebook fallback
    expect(r.note).not.toContain(secret);
    const s = await voice.verify();
    expect(s.health).toBe('unavailable');
    expect(s.translation.available).toBe(false);
    expect(JSON.stringify(s)).not.toContain(secret);
  });

  it('reports healthy only after real calls succeed', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/translate')) return jsonResponse({ translated_text: 'दुकान में आपका स्वागत है' });
      if (String(url).endsWith('/text-to-speech')) return jsonResponse({ audios: ['UklGRg=='] });
      return jsonResponse({ transcript: 'Do you have this shirt in size L?', language_code: 'en-IN' });
    }) as unknown as typeof fetch;
    const voice = new VoiceService(new SarvamProvider({ apiKey: 'k-123456', baseUrl: 'http://s', timeoutMs: 1000, fetchImpl, speakerOverrides: {} }));
    expect(voice.status().health).toBe('unverified');
    const s = await voice.verify();
    expect(s.health).toBe('healthy');
    expect(Object.values(s.sarvamLastCalls).every((c) => c?.ok)).toBe(true);
  });
});
