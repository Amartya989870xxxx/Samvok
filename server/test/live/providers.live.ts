import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { SamTurnResponse } from '../../../shared/types';
import { createApp, createContext } from '../../src/app';
import { loadConfig } from '../../src/config';
import { GeminiProvider, GroqProvider, ReasoningError } from '../../src/reasoning/providers';
import { ReasoningService } from '../../src/reasoning/reasoningService';
import { SAM_COMMAND_SCHEMA, validateModelCommand } from '../../src/sam/interpret';
import { SarvamProvider } from '../../src/voice/sarvamProvider';
import { openTestDatabase } from '../fixtures/demoStore';

/**
 * REAL provider calls. Outcomes only are asserted and printed; keys are never logged.
 * Skipped automatically when a key is missing.
 */
if (fs.existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig();
const sarvam = new SarvamProvider(config.sarvam);
const gemini = new GeminiProvider({ ...config.reasoning.gemini, timeoutMs: 30_000 });
const groq = new GroqProvider({ ...config.reasoning.groq, timeoutMs: 30_000 });
const probe = (text: string) => ({
  system: 'You are SAM in a shop app. Map the request to exactly one tool.',
  user: JSON.stringify({ request: text, page: '/', role: 'owner', categories: ['shirt', 'jacket'], colours: ['blue', 'black'], sources: [] }),
  schemaName: 'sam_command',
  schema: SAM_COMMAND_SCHEMA,
});
const secrets = [config.sarvam.apiKey, config.reasoning.gemini.apiKey, config.reasoning.groq.apiKey].filter((k): k is string => !!k);
const noSecrets = (v: unknown) => { const s = JSON.stringify(v); for (const k of secrets) expect(s.includes(k)).toBe(false); };

/** Retries only on documented retryable failures (overload, rate limit, timeout). */
async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      if (!(e instanceof ReasoningError && e.retryable) || i >= attempts) throw e;
      await new Promise((r) => setTimeout(r, 5000 * i));
    }
  }
}

describe.skipIf(!sarvam.isConfigured())('Sarvam (real)', () => {
  it('Translate en→hi returns Devanagari text', async () => {
    const r = await sarvam.translate('Do you have blue shirts in size L?', 'en-IN', 'hi-IN');
    expect(r.status).toBe('translated');
    expect(r.text).toMatch(/[ऀ-ॿ]/);
  });

  it('Bulbul v4 Flash speaks English; Saaras v4 transcribes it back (keyterms, transcribe mode)', async () => {
    const speech = await sarvam.synthesize('Do you have leather jackets in XL size?', 'en-IN');
    expect(speech).toMatchObject({ model: 'bulbul:v4-flash', mimeType: 'audio/wav' });
    const audio = Buffer.from(speech.audios.join(''), 'base64');
    expect(audio.subarray(0, 4).toString()).toBe('RIFF');
    const stt = await sarvam.transcribe(audio, 'audio/wav', 'en-IN', { keyterms: ['leather', 'jacket', 'XL', 'XL size'] });
    console.log(`[live] Saaras en-IN: "${stt.transcript}" (mode ${stt.mode}, keyterms ${stt.keytermCount})`);
    expect(stt.mode).toBe('transcribe');
    expect(stt.transcript.toLowerCase()).toMatch(/leather/);
    expect(stt.transcript).toMatch(/XL/i);
  });

  it('Tamil speech round trip in codemix mode keeps Tamil script', async () => {
    const speech = await sarvam.synthesize('எனக்கு நீல சட்டை வேண்டும்', 'ta-IN');
    const stt = await sarvam.transcribe(Buffer.from(speech.audios.join(''), 'base64'), 'audio/wav', 'ta-IN', { keyterms: ['shirt', 'XL'] });
    console.log(`[live] Saaras ta-IN codemix: "${stt.transcript}"`);
    expect(stt.mode).toBe('codemix');
    expect(stt.transcript).toMatch(/[஀-௿]/);
  });

  it('auto-detects the language when it is unknown', async () => {
    const speech = await sarvam.synthesize('मुझे नीली शर्ट चाहिए', 'hi-IN');
    const stt = await sarvam.transcribe(Buffer.from(speech.audios.join(''), 'base64'), 'audio/wav', null);
    console.log(`[live] Saaras unknown → ${stt.languageCode} (p=${stt.languageProbability}): "${stt.transcript}"`);
    expect(stt.languageCode).toBe('hi-IN');
  });
});

describe.skipIf(!groq.isConfigured())(`Groq ${config.reasoning.groq.model} (real)`, () => {
  it('returns a structured command that passes validation', async () => {
    const raw = await withRetry(() => groq.generate(probe('take me to the inventory page')));
    const cmd = validateModelCommand(raw, []);
    console.log(`[live] Groq → ${JSON.stringify(cmd && { tool: cmd.tool, destination: cmd.destination })}`);
    expect(cmd).toMatchObject({ tool: 'navigate', destination: 'inventory' });
  });
});

describe.skipIf(!gemini.isConfigured())(`Gemini ${config.reasoning.gemini.model} (real)`, () => {
  it('returns a structured command that passes validation', async () => {
    const raw = await withRetry(() => gemini.generate(probe('how many blue shirts do I have?')));
    const cmd = validateModelCommand(raw, []);
    console.log(`[live] Gemini → ${JSON.stringify(cmd && { tool: cmd.tool, category: cmd.category, colour: cmd.colour })}`);
    expect(cmd).toMatchObject({ tool: 'stock_query', category: 'shirt', colour: 'blue' });
  });

  it('a non-existent model is a non-retryable error (no silent retry)', async () => {
    const bad = new GeminiProvider({ ...config.reasoning.gemini, model: 'gemini-model-that-does-not-exist', timeoutMs: 20_000 });
    const err = await bad.generate(probe('hello')).catch((e) => e as ReasoningError);
    expect(err).toBeInstanceOf(ReasoningError);
    expect((err as ReasoningError).retryable).toBe(false);
    noSecrets((err as Error).message);
  });
});

describe.skipIf(!gemini.isConfigured() && !groq.isConfigured())('SAM end to end with real providers', () => {
  it('a SAM request is interpreted by a real model, executed against SQLite, and never leaks keys', async () => {
    const ctx = createContext(openTestDatabase(), { ...config, databasePath: ':memory:', providerStartupCheck: false });
    const agent = request(createApp(ctx));
    const res = await agent.post('/api/sam/turn').send({ text: 'I would like to see how many shirts there are', language: 'en-IN' }).expect(200);
    const body = res.body as SamTurnResponse;
    console.log(`[live] SAM reasoning: ${body.reasoning.provider} ${body.reasoning.model ?? ''} ${body.reasoning.fallbackReason ?? ''}`);
    expect(['gemini', 'groq']).toContain(body.reasoning.provider);
    const shirts = (ctx.db.prepare("SELECT SUM(stock) AS n FROM products WHERE category = 'shirt' AND active = 1").get() as { n: number }).n;
    expect(body.reply.text).toMatch(new RegExp(`^There are ${shirts} shirts in stock`)); // the real SQL sum
    noSecrets(body);
    noSecrets((await agent.get('/api/health').expect(200)).body);
  });

  it('fallback over the real network: a failing primary hands over to Groq or the rules', async () => {
    const reasoning = new ReasoningService(config.reasoning, {
      gemini: new GeminiProvider({ ...config.reasoning.gemini, model: 'gemini-model-that-does-not-exist', timeoutMs: 20_000 }),
      groq,
    });
    const out = await reasoning.generate(probe('take me to inventory'), (raw) => validateModelCommand(raw, []));
    console.log(`[live] chain with broken Gemini model: ${out.attempts.map((a) => `${a.provider}:${a.ok ? 'ok' : a.error}`).join(' → ')}`);
    // A 404/400 for a bad model is not retryable: Groq is not tried, and the caller uses the rules.
    expect(out.provider).toBeNull();
    expect(out.attempts).toHaveLength(1);
    expect(out.fallbackReason).toMatch(/^gemini HTTP (400|404)/);
  });
});
