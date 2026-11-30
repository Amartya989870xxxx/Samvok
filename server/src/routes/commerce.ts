import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { AppError } from '../lib/errors';
import { assertSessionAccess, requireStaff } from '../middleware/auth';
import { actorName } from '../services/auth';
import { getStoreSettings } from '../services/store';
import { decideDiscount, listDiscountRequests, requestDiscount } from '../services/discounts';
import { createOrder, getOrder, listOrders, quoteForSession, updateOrderStatus } from '../services/orders';
import { idParam, sessionIdSchema } from './schemas';

export function discountRoutes(ctx: AppContext): Router {
  const r = Router();

  const createBody = z.strictObject({ sessionId: sessionIdSchema, requestedBps: z.number().int().min(1).max(10_000).nullable().optional() });
  r.post('/', (req, res) => {
    const body = createBody.parse(req.body);
    assertSessionAccess(req, body.sessionId);
    const { request, created } = requestDiscount(ctx.db, body.sessionId, body.requestedBps ?? null);
    res.status(created ? 201 : 200).json({ request, created });
  });

  r.get('/', requireStaff, (req, res) => {
    const status = z.enum(['pending', 'approved', 'rejected', 'used']).optional().parse(req.query.status);
    res.json({ requests: listDiscountRequests(ctx.db, { status }) });
  });

  const decisionBody = z.strictObject({
    decision: z.enum(['approve', 'reject']),
    approvedBps: z.number().int().min(1).max(10_000).optional(),
    note: z.string().trim().max(200).optional(),
  });
  r.post('/:id/decision', requireStaff, async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = decisionBody.parse(req.body);
    if (req.auth.staff!.role !== 'owner' && !getStoreSettings(ctx.db).shopkeepersCanApproveDiscounts) {
      throw new AppError('FORBIDDEN', 'Only the owner can decide discounts in this shop');
    }
    const request = decideDiscount(ctx.db, id, body, actorName(req.auth.staff));
    await ctx.conversation.announceDiscountDecision(request);
    res.json({ request, quote: quoteForSession(ctx.db, request.sessionId) });
  });

  return r;
}

export function orderRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get('/preview', (req, res) => {
    const sessionId = sessionIdSchema.parse(req.query.sessionId);
    assertSessionAccess(req, sessionId);
    res.json({ quote: quoteForSession(ctx.db, sessionId) });
  });

  const createBody = z.strictObject({
    sessionId: sessionIdSchema,
    confirmed: z.literal(true, { error: 'The customer must explicitly confirm the order' }),
    expectedTotalPaise: z.number().int().min(0),
  });
  r.post('/', async (req, res) => {
    const raw = z.object({ sessionId: sessionIdSchema }).parse(req.body);
    assertSessionAccess(req, raw.sessionId);
    if (req.body?.confirmed !== true) throw new AppError('CONFIRMATION_REQUIRED', 'The customer must explicitly confirm the order');
    const body = createBody.parse(req.body);
    const order = createOrder(ctx.db, body);
    await ctx.conversation.announceOrder(order);
    res.status(201).json({ order });
  });

  r.get('/', requireStaff, (_req, res) => {
    res.json({ orders: listOrders(ctx.db) });
  });

  r.get('/:id', (req, res) => {
    const { id } = idParam.parse(req.params);
    const order = getOrder(ctx.db, id);
    if (!req.auth.staff && (!order.sessionId || req.auth.customerSessionId !== order.sessionId)) throw new AppError('FORBIDDEN', 'Not your order');
    res.json({ order });
  });

  const statusBody = z.strictObject({ status: z.enum(['completed', 'cancelled']) });
  r.patch('/:id/status', requireStaff, (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ order: updateOrderStatus(ctx.db, id, statusBody.parse(req.body).status, actorName(req.auth.staff)) });
  });

  return r;
}
