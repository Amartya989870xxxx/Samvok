import express, { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { AppError } from '../lib/errors';
import { requireAnyParty, requireVoiceParty } from '../middleware/auth';
import { rateLimit } from '../middleware/rateLimit';
import { catalogueKeyterms } from '../conversation/vocabulary';
import { languageCode } from './schemas';

/** ~15 s of compressed speech is far below this; it bounds abuse of the paid API. */
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
const AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/flac'];

export function voiceRoutes(ctx: AppContext): Router {
  const r = Router();
  const limiter = rateLimit({ windowMs: 60_000, max: 60, key: 'voice' });
  // Public SAM visitors share a tighter budget for the paid speech API.
  const guestLimit = rateLimit({ windowMs: 60_000, max: 20, key: 'sam-guest-voice' });
  const guestLimiter: RequestHandler = (req, res, next) => (req.auth.staff || req.auth.customerSessionId ? next() : guestLimit(req, res, next));

  r.get('/status', (_req, res) => {
    res.json(ctx.voice.status());
  });

  /**
   * Body: raw audio bytes (Content-Type audio/*). Query: ?language=hi-IN (the speaker's language when known;
   * omit or pass "unknown" to auto-detect). Recognition is biased with keyterms from the live catalogue.
   * Header X-Recording-Seconds: client-measured duration; rejected above the 15 s prototype limit.
   */
  r.post(
    '/transcribe',
    requireVoiceParty,
    limiter,
    guestLimiter,
    express.raw({ type: (req) => (req.headers['content-type'] ?? '').startsWith('audio/'), limit: MAX_AUDIO_BYTES }),
    async (req, res) => {
      const mime = (req.get('content-type') ?? '').split(';')[0]!.trim();
      if (!AUDIO_TYPES.includes(mime)) throw new AppError('VALIDATION_ERROR', `Unsupported audio type ${mime || '(none)'}`);
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new AppError('VALIDATION_ERROR', 'Audio body is empty');
      const seconds = Number(req.get('x-recording-seconds') ?? '0');
      const max = ctx.config.maxRecordingSeconds;
      if (Number.isFinite(seconds) && seconds > max + 1) throw new AppError('VALIDATION_ERROR', `Recordings are limited to ${max} seconds`);
      const language = req.query.language && req.query.language !== 'unknown' ? languageCode.parse(req.query.language) : null;
      const result = await ctx.voice.transcribe(req.body, mime, language, { keyterms: catalogueKeyterms(ctx.db, language) });
      res.json(result);
    },
  );

  const translateBody = z.strictObject({ text: z.string().trim().min(1).max(2000), source: languageCode, target: languageCode });
  r.post('/translate', requireAnyParty, limiter, async (req, res) => {
    const { text, source, target } = translateBody.parse(req.body);
    res.json(await ctx.voice.translate(text, source, target));
  });

  const speakBody = z.strictObject({ text: z.string().trim().min(1).max(2500), language: languageCode });
  r.post('/speak', requireVoiceParty, limiter, guestLimiter, async (req, res) => {
    const { text, language } = speakBody.parse(req.body);
    res.json(await ctx.voice.synthesize(text, language));
  });

  const identifyBody = z.strictObject({ text: z.string().trim().min(1).max(2000) });
  r.post('/identify', async (req, res) => {
    const { text } = identifyBody.parse(req.body);
    res.json(await ctx.voice.identify(text));
  });

  return r;
}
