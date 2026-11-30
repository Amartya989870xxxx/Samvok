import type { Db } from '../db/connection';
import { transaction } from '../db/connection';
import type { DiscountRequest, DiscountStatus } from '../../../shared/types';
import { formatBps } from '../../../shared/money';
import { AppError } from '../lib/errors';
import { nowIso } from '../lib/time';
import { recordAudit } from './audit';
import { buildQuote } from './pricing';
import { assertActive, getSession } from './sessions';
import { getStoreSettings } from './store';

interface Row {
  id: number; session_id: string; requested_bps: number | null; approved_bps: number | null; status: string;
  subtotal_paise_at_request: number; max_discount_bps_at_decision: number | null; decided_at: string | null;
  note: string | null; created_at: string;
}

const map = (r: Row): DiscountRequest => ({
  id: r.id,
  sessionId: r.session_id,
  requestedBps: r.requested_bps,
  approvedBps: r.approved_bps,
  status: r.status as DiscountStatus,
  subtotalPaiseAtRequest: r.subtotal_paise_at_request,
  maxDiscountBpsAtDecision: r.max_discount_bps_at_decision,
  decidedAt: r.decided_at,
  note: r.note,
  createdAt: r.created_at,
});

export function getDiscountRequest(db: Db, id: number): DiscountRequest {
  const row = db.prepare('SELECT * FROM discount_requests WHERE id = ?').get(id) as unknown as Row | undefined;
  if (!row) throw new AppError('NOT_FOUND', `Discount request ${id} not found`);
  return map(row);
}

export function listDiscountRequests(db: Db, filter: { status?: DiscountStatus; sessionId?: string } = {}): DiscountRequest[] {
  const where: string[] = [];
  const params: string[] = [];
  if (filter.status) { where.push('status = ?'); params.push(filter.status); }
  if (filter.sessionId) { where.push('session_id = ?'); params.push(filter.sessionId); }
  const rows = db.prepare(`SELECT * FROM discount_requests ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 200`).all(...params) as unknown as Row[];
  return rows.map(map);
}

/** The approved, not-yet-used discount for a session (latest wins), or null. */
export function activeApprovedDiscount(db: Db, sessionId: string): DiscountRequest | null {
  const row = db.prepare(`SELECT * FROM discount_requests WHERE session_id = ? AND status = 'approved' ORDER BY id DESC LIMIT 1`).get(sessionId) as unknown as Row | undefined;
  return row ? map(row) : null;
}

export interface CreateDiscountResult { request: DiscountRequest; created: boolean }

/**
 * Step 1–2 of the discount flow: the customer asks and Samvok records a pending request.
 * Nothing about the price changes until the shopkeeper decides.
 */
export function requestDiscount(db: Db, sessionId: string, requestedBps: number | null): CreateDiscountResult {
  if (requestedBps !== null && (!Number.isSafeInteger(requestedBps) || requestedBps < 1 || requestedBps > 10_000)) {
    throw new AppError('VALIDATION_ERROR', 'Requested discount must be between 0.01% and 100%');
  }
  return transaction(db, () => {
    const session = getSession(db, sessionId);
    assertActive(session);
    if (session.cart.length === 0) throw new AppError('CONFLICT', 'Add items before requesting a discount');
    const pending = db.prepare(`SELECT * FROM discount_requests WHERE session_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`).get(sessionId) as unknown as Row | undefined;
    if (pending) return { request: map(pending), created: false };
    const quote = buildQuote(db, session.cart);
    const res = db.prepare(
      `INSERT INTO discount_requests (session_id, requested_bps, status, subtotal_paise_at_request, created_at) VALUES (?, ?, 'pending', ?, ?)`,
    ).run(sessionId, requestedBps, quote.subtotalPaise, nowIso());
    const request = getDiscountRequest(db, Number(res.lastInsertRowid));
    recordAudit(db, { actor: 'customer', action: 'discount.requested', entityType: 'discount_request', entityId: request.id, details: { sessionId, requestedBps, subtotalPaise: quote.subtotalPaise } });
    return { request, created: true };
  });
}

export interface DiscountDecisionInput {
  decision: 'approve' | 'reject';
  /** Required when the customer did not name a percentage. Defaults to the requested amount. */
  approvedBps?: number;
  note?: string;
}

/**
 * Steps 3–5: an authenticated staff member decides. The backend enforces the
 * store's configured maximum regardless of what the client sends.
 */
export function decideDiscount(db: Db, id: number, input: DiscountDecisionInput, actor: string): DiscountRequest {
  return transaction(db, () => {
    const req = getDiscountRequest(db, id);
    if (req.status !== 'pending') throw new AppError('CONFLICT', `Discount request is already ${req.status}`);
    const session = getSession(db, req.sessionId);
    assertActive(session);
    const { maxDiscountBps } = getStoreSettings(db);
    const now = nowIso();

    if (input.decision === 'reject') {
      db.prepare(`UPDATE discount_requests SET status = 'rejected', decided_at = ?, decided_by = ?, note = ?, max_discount_bps_at_decision = ? WHERE id = ?`)
        .run(now, actor, input.note ?? null, maxDiscountBps, id);
      recordAudit(db, { actor, action: 'discount.rejected', entityType: 'discount_request', entityId: id, details: { note: input.note ?? null } });
      return getDiscountRequest(db, id);
    }

    const approvedBps = input.approvedBps ?? req.requestedBps;
    if (approvedBps == null) throw new AppError('VALIDATION_ERROR', 'Choose a discount percentage to approve');
    if (!Number.isSafeInteger(approvedBps) || approvedBps < 1) throw new AppError('VALIDATION_ERROR', 'Approved discount must be a positive whole number of basis points');
    if (approvedBps > maxDiscountBps) {
      recordAudit(db, { actor, action: 'discount.approval_blocked', entityType: 'discount_request', entityId: id, details: { approvedBps, maxDiscountBps } });
      throw new AppError('DISCOUNT_NOT_ALLOWED', `Discount of ${formatBps(approvedBps)} exceeds the store maximum of ${formatBps(maxDiscountBps)}`, { approvedBps, maxDiscountBps });
    }
    if (req.requestedBps != null && approvedBps > req.requestedBps) {
      throw new AppError('DISCOUNT_NOT_ALLOWED', 'Approved discount cannot be more than the customer asked for');
    }
    // A newer approval supersedes any older unused one for the same conversation.
    db.prepare(`UPDATE discount_requests SET status = 'rejected', note = 'Superseded by a newer approval' WHERE session_id = ? AND status = 'approved'`).run(req.sessionId);
    db.prepare(`UPDATE discount_requests SET status = 'approved', approved_bps = ?, decided_at = ?, decided_by = ?, note = ?, max_discount_bps_at_decision = ? WHERE id = ?`)
      .run(approvedBps, now, actor, input.note ?? null, maxDiscountBps, id);
    recordAudit(db, { actor, action: 'discount.approved', entityType: 'discount_request', entityId: id, details: { requestedBps: req.requestedBps, approvedBps, maxDiscountBps } });
    return getDiscountRequest(db, id);
  });
}
