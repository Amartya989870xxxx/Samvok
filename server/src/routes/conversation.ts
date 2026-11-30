import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { AppError } from '../lib/errors';
import { assertSessionAccess, requireStaff } from '../middleware/auth';
import { rateLimit } from '../middleware/rateLimit';
import { createSession, getSession, latestActiveSession, setCartQuantity, updateSession } from '../services/sessions';
import { recordAudit } from '../services/audit';
import { actorName } from '../services/auth';
import { orderForSession } from '../services/orders';
import { languageCode, sessionIdSchema } from './schemas';

export function conversationRoutes(ctx: AppContext): Router {
  const r = Router();

  const createBody = z.strictObject({ customerLanguage: languageCode });
  r.post('/sessions', rateLimit({ windowMs: 60_000, max: 30, key: 'session' }), async (req, res) => {
    const { customerLanguage } = createBody.parse(req.body);
    const { session, customerToken } = createSession(ctx.db, customerLanguage);
    await ctx.conversation.greet(session.id);
    res.status(201).json({ customerToken, snapshot: ctx.conversation.snapshot(session.id) });
  });

  r.get('/active', requireStaff, (_req, res) => {
    const session = latestActiveSession(ctx.db);
    res.json({ snapshot: session ? ctx.conversation.snapshot(session.id) : null, order: session ? orderForSession(ctx.db, session.id) : null });
  });

  r.get('/sessions/:id', (req, res) => {
    const id = sessionIdSchema.parse(req.params.id);
    assertSessionAccess(req, id);
    res.json({ snapshot: ctx.conversation.snapshot(id), order: orderForSession(ctx.db, id) });
  });

  const patchBody = z.strictObject({ customerLanguage: languageCode.optional(), shopkeeperLanguage: languageCode.optional() });
  r.patch('/sessions/:id', (req, res) => {
    const id = sessionIdSchema.parse(req.params.id);
    assertSessionAccess(req, id);
    const patch = patchBody.parse(req.body);
    if (patch.shopkeeperLanguage && !req.auth.staff) throw new AppError('FORBIDDEN', 'Only staff can change the shopkeeper language');
    updateSession(ctx.db, id, patch);
    res.json({ snapshot: ctx.conversation.snapshot(id) });
  });

  const cartBody = z.strictObject({ productId: z.number().int().positive(), quantity: z.number().int().min(0).max(50) });
  r.put('/sessions/:id/cart', (req, res) => {
    const id = sessionIdSchema.parse(req.params.id);
    assertSessionAccess(req, id);
    const { productId, quantity } = cartBody.parse(req.body);
    setCartQuantity(ctx.db, id, productId, quantity);
    res.json({ snapshot: ctx.conversation.snapshot(id) });
  });

  r.post('/sessions/:id/close', (req, res) => {
    const id = sessionIdSchema.parse(req.params.id);
    assertSessionAccess(req, id);
    const s = getSession(ctx.db, id);
    if (s.status !== 'closed') {
      updateSession(ctx.db, id, { status: 'closed' });
      recordAudit(ctx.db, { actor: req.auth.staff ? actorName(req.auth.staff) : 'customer', action: 'conversation.closed', entityType: 'conversation', entityId: id });
    }
    res.json({ ok: true });
  });

  const turnBody = z.strictObject({
    sessionId: sessionIdSchema,
    speaker: z.enum(['customer', 'shopkeeper']),
    text: z.string().trim().min(1, 'Say or type something first').max(500),
    language: languageCode,
    inputMode: z.enum(['voice', 'text', 'demo-phrase']).optional(),
    /** Speech recogniser confidence (0–1) when the text came from the microphone. */
    confidence: z.number().min(0).max(1).optional(),
  });
  r.post('/turn', rateLimit({ windowMs: 60_000, max: 90, key: 'turn' }), async (req, res) => {
    const body = turnBody.parse(req.body);
    // Customer turns need the customer's own conversation token; shopkeeper turns need staff login.
    // A spoken claim ("I am the owner") is just text and grants nothing.
    if (body.speaker === 'shopkeeper') {
      if (!req.auth.staff) throw new AppError('UNAUTHORIZED', 'Shopkeeper messages require owner login');
      res.json({ snapshot: await ctx.conversation.shopkeeperTurn(body.sessionId, body.text, body.language) });
      return;
    }
    if (req.auth.customerSessionId !== body.sessionId) throw new AppError('FORBIDDEN', 'Customer messages require this conversation’s customer token');
    res.json({ snapshot: await ctx.conversation.customerTurn(body.sessionId, body.text, body.language, { inputMode: body.inputMode, confidence: body.confidence }) });
  });

  return r;
}
