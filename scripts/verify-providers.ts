/**
 * Makes small real requests to each configured provider through Samvok's own
 * adapters and prints only outcomes (ok/failed, latency, sizes, model IDs).
 * Never prints keys or environment values.  Usage: npm run verify:providers
 */
import fs from 'node:fs';
import { loadConfig } from '../server/src/config';
import { GeminiProvider, GroqProvider } from '../server/src/reasoning/providers';
import { SAM_COMMAND_SCHEMA, validateModelCommand } from '../server/src/sam/interpret';
import { SarvamProvider } from '../server/src/voice/sarvamProvider';

if (fs.existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig();
const results: { check: string; ok: boolean; ms: number; detail: string }[] = [];
/** `--only=gemini,groq,sarvam` limits the checks. Retryable failures (busy, 5xx, timeout) are retried up to 3 times. */
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const want = (p: string) => !only || only.includes(p);

async function check(name: string, fn: () => Promise<string>) {
  const t0 = Date.now();
  for (let attempt = 1; ; attempt++) {
    try { results.push({ check: name, ok: true, ms: 0, detail: await fn() + (attempt > 1 ? ` (attempt ${attempt})` : '') }); break; }
    catch (e) {
      const retryable = (e as { retryable?: boolean }).retryable === true;
      if (retryable && attempt < 3) { await new Promise((r) => setTimeout(r, 4000 * attempt)); continue; }
      results.push({ check: name, ok: false, ms: 0, detail: `${e instanceof Error ? e.message : String(e)} (after ${attempt} attempt${attempt > 1 ? 's' : ''})` });
      break;
    }
  }
  results.at(-1)!.ms = Date.now() - t0;
}

const sarvam = new SarvamProvider(config.sarvam);
const req = { system: 'Map the request to one tool.', user: JSON.stringify({ request: 'take me to inventory', page: '/', role: 'owner', categories: ['shirt'], colours: ['blue'], sources: [] }), schemaName: 'sam_command', schema: SAM_COMMAND_SCHEMA };

if (!want('sarvam')) { /* skipped */ } else if (sarvam.isConfigured()) {
  await check('sarvam translate en→hi', async () => {
    const r = await sarvam.translate('Do you have blue shirts in size L?', 'en-IN', 'hi-IN');
    if (r.status !== 'translated' || !r.text) throw new Error(`status ${r.status}`);
    return `translated (${r.text.length} chars, Devanagari=${/[ऀ-ॿ]/.test(r.text)})`;
  });
  let wav: Buffer | null = null;
  await check('sarvam TTS en-IN (bulbul)', async () => {
    const r = await sarvam.synthesize('Do you have leather jackets in XL size?', 'en-IN');
    wav = Buffer.from(r.audios.join(''), 'base64');
    return `${r.model} speaker ${r.speaker}, ${wav.length} bytes ${r.mimeType}`;
  });
  await check('sarvam TTS ta-IN (bulbul)', async () => {
    const r = await sarvam.synthesize('வணக்கம், எனக்கு நீல சட்டை வேண்டும்', 'ta-IN');
    return `${r.model} speaker ${r.speaker}, ${Buffer.from(r.audios[0]!, 'base64').length} bytes`;
  });
  await check('sarvam STT en-IN (saaras:v4, keyterms)', async () => {
    if (!wav) throw new Error('no audio from TTS step');
    const r = await sarvam.transcribe(wav, 'audio/wav', 'en-IN', { keyterms: ['leather', 'jacket', 'XL', 'XL size'] });
    return `mode ${r.mode}, keyterms ${r.keytermCount}, transcript: "${r.transcript}"`;
  });
} else results.push({ check: 'sarvam', ok: false, ms: 0, detail: 'not configured' });

const gemini = new GeminiProvider({ ...config.reasoning.gemini, timeoutMs: 20000 });
if (!want('gemini')) { /* skipped */ } else if (gemini.isConfigured()) {
  await check(`gemini ${gemini.model} structured`, async () => {
    const raw = await gemini.generate(req);
    const v = validateModelCommand(raw, []);
    if (!v) throw new Error(`output failed validation: ${JSON.stringify(raw).slice(0, 200)}`);
    return `tool=${v.tool} destination=${v.destination}`;
  });
} else results.push({ check: 'gemini', ok: false, ms: 0, detail: 'not configured' });

const groq = new GroqProvider({ ...config.reasoning.groq, timeoutMs: 20000 });
if (!want('groq')) { /* skipped */ } else if (groq.isConfigured()) {
  await check(`groq ${groq.model} structured`, async () => {
    const raw = await groq.generate(req);
    const v = validateModelCommand(raw, []);
    if (!v) throw new Error(`output failed validation: ${JSON.stringify(raw).slice(0, 200)}`);
    return `tool=${v.tool} destination=${v.destination}`;
  });
} else results.push({ check: 'groq', ok: false, ms: 0, detail: 'not configured' });

for (const r of results) console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.check} (${r.ms} ms): ${r.detail}`);
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
