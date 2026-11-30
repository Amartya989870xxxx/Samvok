import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { requireOwner } from '../middleware/auth';
import { rateLimit } from '../middleware/rateLimit';
import { dashboard } from '../services/analytics';
import { actorName, createStaffAccount, listStaffAccounts, updateStaffAccount } from '../services/auth';
import { issueSamGuestToken } from '../services/samGuests';
import { verifyProviders } from '../services/providerHealth';
import { deleteKnowledgeDoc, listKnowledgeDocs, saveKnowledgeDoc, searchKnowledge } from '../sam/knowledge';
import { idParam, languageCode } from './schemas';

const pin = z.string().regex(/^\d{4,8}$/, 'PIN must be 4–8 digits');

/** What each role may do. The same rules are enforced by route middleware. */
export const PERMISSIONS = [
  { action: 'Use the customer screen', owner: true, shopkeeper: true },
  { action: 'Reply to customers at the counter', owner: true, shopkeeper: true },
  { action: 'View products and stock', owner: true, shopkeeper: true },
  { action: 'Manage orders (hand over, cancel)', owner: true, shopkeeper: true },
  { action: 'Approve or reject discounts (within the limit)', owner: true, shopkeeper: 'if allowed in settings' },
  { action: 'Add products, change prices and stock', owner: true, shopkeeper: false },
  { action: 'Confirm SAM inventory changes', owner: true, shopkeeper: false },
  { action: 'Business settings and discount limit', owner: true, shopkeeper: false },
  { action: 'Employees and PINs', owner: true, shopkeeper: false },
  { action: 'Dashboard, activity log, AI configuration', owner: true, shopkeeper: false },
] as const;

export function businessRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get('/dashboard', requireOwner, (_req, res) => {
    res.json(dashboard(ctx.db, ctx.config.storeUtcOffsetMinutes));
  });

  r.get('/permissions', (_req, res) => res.json({ permissions: PERMISSIONS }));

  /** Owner-triggered real connection check for Sarvam, Gemini and Groq (small requests, no business data). */
  r.post('/providers/verify', requireOwner, rateLimit({ windowMs: 60_000, max: 3, key: 'verify' }), async (_req, res) => {
    res.json(await verifyProviders(ctx));
  });

  // Employees
  r.get('/staff-accounts', requireOwner, (_req, res) => res.json({ accounts: listStaffAccounts(ctx.db) }));
  r.post('/staff-accounts', requireOwner, (req, res) => {
    const body = z.strictObject({ name: z.string().trim().min(1).max(60), role: z.enum(['owner', 'shopkeeper']), pin }).parse(req.body);
    res.status(201).json({ account: createStaffAccount(ctx.db, body, actorName(req.auth.staff)) });
  });
  r.patch('/staff-accounts/:id', requireOwner, (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z.strictObject({ name: z.string().trim().min(1).max(60).optional(), role: z.enum(['owner', 'shopkeeper']).optional(), pin: pin.optional(), active: z.boolean().optional() }).parse(req.body);
    res.json({ account: updateStaffAccount(ctx.db, id, body, actorName(req.auth.staff)) });
  });

  // Knowledge base (policies, FAQs, shop information) for SAM.
  r.get('/knowledge', requireOwner, (_req, res) => res.json({ docs: listKnowledgeDocs(ctx.db) }));
  const docBody = z.strictObject({ kind: z.enum(['policy', 'faq', 'info']), title: z.string().trim().min(2).max(120), body: z.string().trim().min(5).max(4000), active: z.boolean().optional() });
  r.post('/knowledge', requireOwner, (req, res) => {
    res.status(201).json({ doc: saveKnowledgeDoc(ctx.db, docBody.parse(req.body)) });
  });
  r.patch('/knowledge/:id', requireOwner, (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ doc: saveKnowledgeDoc(ctx.db, { id, ...docBody.parse(req.body) }) });
  });
  r.delete('/knowledge/:id', requireOwner, (req, res) => {
    const { id } = idParam.parse(req.params);
    deleteKnowledgeDoc(ctx.db, id);
    res.json({ ok: true });
  });
  r.get('/knowledge/search', (req, res) => {
    const q = z.string().trim().min(1).max(200).parse(req.query.q);
    res.json({ results: searchKnowledge(ctx.db, q, 5).map(({ id, source, title, snippet }) => ({ id, source, title, snippet })) });
  });

  return r;
}

export function samRoutes(ctx: AppContext): Router {
  const r = Router();
  const limiter = rateLimit({ windowMs: 60_000, max: 40, key: 'sam' });

  /** A visitor token that lets SAM use server speech on public pages. It grants nothing else. */
  r.post('/session', rateLimit({ windowMs: 60_000, max: 10, key: 'sam-session' }), (_req, res) => {
    res.status(201).json(issueSamGuestToken());
  });

  const turnBody = z.strictObject({
    text: z.string().trim().min(1, 'Say or type something first').max(500),
    language: languageCode,
    page: z.string().trim().max(120).nullable().optional(),
    inputMode: z.enum(['voice', 'text']).optional(),
    confidence: z.number().min(0).max(1).optional(),
  });
  r.post('/turn', limiter, async (req, res) => {
    const body = turnBody.parse(req.body);
    res.json(await ctx.sam.turn({ ...body, page: body.page ?? null }, req.auth));
  });

  r.post('/proposals/:id/confirm', requireOwner, (req, res) => {
    const id = z.uuid().parse(req.params.id);
    res.json(ctx.sam.confirmProposal(id, req.auth.staff!));
  });
  r.post('/proposals/:id/cancel', requireOwner, (req, res) => {
    const id = z.uuid().parse(req.params.id);
    res.json(ctx.sam.cancelProposal(id, req.auth.staff!));
  });

  r.get('/status', (_req, res) => res.json({ reasoning: ctx.reasoning.status(), voice: ctx.voice.status() }));

  return r;
}
