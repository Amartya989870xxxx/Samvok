import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors';

/** Tiny fixed-window in-memory rate limiter (single-process prototype). */
export function rateLimit(opts: { windowMs: number; max: number; key?: string }): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req, _res, next) => {
    const id = `${opts.key ?? ''}:${req.ip}`;
    const now = Date.now();
    const entry = hits.get(id);
    if (!entry || entry.resetAt < now) {
      hits.set(id, { count: 1, resetAt: now + opts.windowMs });
      return next();
    }
    entry.count++;
    if (entry.count > opts.max) return next(new AppError('RATE_LIMITED', 'Too many requests, slow down a little'));
    next();
  };
}
