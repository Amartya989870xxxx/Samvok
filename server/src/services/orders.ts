import type { Db } from '../db/connection';
import { transaction } from '../db/connection';
import type { Order, OrderItem, OrderStatus, Quote } from '../../../shared/types';
import { formatPaise } from '../../../shared/money';
import { AppError } from '../lib/errors';
import { nowIso } from '../lib/time';
import { recordAudit } from './audit';
import { activeApprovedDiscount } from './discounts';
import { decrementStock, incrementStock } from './inventory';
import { buildQuote } from './pricing';
import { assertActive, getSession, updateSession } from './sessions';
import { getStoreSettings } from './store';

/** Current quote for a conversation, including any approved (unused) discount. */
export function quoteForSession(db: Db, sessionId: string): Quote {
  const session = getSession(db, sessionId);
  const discount = activeApprovedDiscount(db, sessionId);
  let bps = discount?.approvedBps ?? 0;
  // Defence in depth: if the owner lowered the maximum after approval, cap at the current maximum.
  const { maxDiscountBps } = getStoreSettings(db);
  if (bps > maxDiscountBps) bps = maxDiscountBps;
  return buildQuote(db, session.cart, { bps, requestId: discount?.id ?? null });
}

export interface CreateOrderInput {
  sessionId: string;
  /** Must be literally true: orders are never created implicitly. */
  confirmed: boolean;
  /** The total the customer saw and confirmed. A mismatch means prices changed and re-confirmation is required. */
  expectedTotalPaise: number;
}

interface OrderRow {
  id: number; order_number: string; session_id: string | null; status: string; payment_status: 'unpaid';
  subtotal_paise: number; discount_bps: number; discount_paise: number; total_paise: number;
  discount_request_id: number | null; created_at: string;
}
interface ItemRow {
  product_id: number; sku: string; name: string; colour: string; size: string; quantity: number; unit_price_paise: number; line_total_paise: number;
}

export function getOrder(db: Db, id: number): Order {
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as unknown as OrderRow | undefined;
  if (!row) throw new AppError('NOT_FOUND', `Order ${id} not found`);
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(id) as unknown as ItemRow[];
  return {
    id: row.id,
    orderNumber: row.order_number,
    sessionId: row.session_id,
    status: row.status as OrderStatus,
    paymentStatus: row.payment_status,
    items: items.map((i): OrderItem => ({
      productId: i.product_id, sku: i.sku, name: i.name, colour: i.colour, size: i.size,
      quantity: i.quantity, unitPricePaise: i.unit_price_paise, lineTotalPaise: i.line_total_paise,
    })),
    subtotalPaise: row.subtotal_paise,
    discountBps: row.discount_bps,
    discountPaise: row.discount_paise,
    totalPaise: row.total_paise,
    discountRequestId: row.discount_request_id,
    createdAt: row.created_at,
  };
}

export function listOrders(db: Db, limit = 50): Order[] {
  const ids = db.prepare('SELECT id FROM orders ORDER BY id DESC LIMIT ?').all(limit) as { id: number }[];
  return ids.map((r) => getOrder(db, r.id));
}

export function orderForSession(db: Db, sessionId: string): Order | null {
  const row = db.prepare('SELECT id FROM orders WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(sessionId) as { id: number } | undefined;
  return row ? getOrder(db, row.id) : null;
}

/**
 * Creates an order from the conversation cart. Prices come from the database,
 * the discount from an approved request, and stock is decremented atomically.
 * Creating an order does NOT mean payment was received.
 */
export function createOrder(db: Db, input: CreateOrderInput): Order {
  if (input.confirmed !== true) throw new AppError('CONFIRMATION_REQUIRED', 'The customer must explicitly confirm the order');
  return transaction(db, () => {
    const session = getSession(db, input.sessionId);
    assertActive(session);
    if (session.cart.length === 0) throw new AppError('CONFLICT', 'Cart is empty');
    const quote = quoteForSession(db, input.sessionId);
    if (quote.problems.length) throw new AppError('INSUFFICIENT_STOCK', quote.problems.join('; '), { problems: quote.problems });
    if (quote.totalPaise !== input.expectedTotalPaise) {
      throw new AppError('PRICE_CHANGED', `The total is now ${formatPaise(quote.totalPaise)}. Please review and confirm again.`, { quote });
    }
    for (const line of quote.lines) decrementStock(db, line.productId, line.quantity);

    const now = nowIso();
    const res = db.prepare(
      `INSERT INTO orders (order_number, session_id, status, payment_status, subtotal_paise, discount_bps, discount_paise, total_paise, discount_request_id, created_at, updated_at)
       VALUES (?, ?, 'confirmed', 'unpaid', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(`PENDING-${now}-${Math.random()}`, input.sessionId, quote.subtotalPaise, quote.discountBps, quote.discountPaise, quote.totalPaise, quote.discountRequestId, now, now);
    const orderId = Number(res.lastInsertRowid);
    const orderNumber = `SV-${now.slice(0, 10).replace(/-/g, '')}-${String(orderId).padStart(4, '0')}`;
    db.prepare('UPDATE orders SET order_number = ? WHERE id = ?').run(orderNumber, orderId);

    const insertItem = db.prepare(
      `INSERT INTO order_items (order_id, product_id, sku, name, colour, size, quantity, unit_price_paise, line_total_paise) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const l of quote.lines) insertItem.run(orderId, l.productId, l.sku, l.name, l.colour, l.size, l.quantity, l.unitPricePaise, l.lineTotalPaise);

    if (quote.discountRequestId) {
      db.prepare(`UPDATE discount_requests SET status = 'used' WHERE id = ? AND status = 'approved'`).run(quote.discountRequestId);
    }
    updateSession(db, input.sessionId, { status: 'ordered' });
    recordAudit(db, {
      actor: 'customer', action: 'order.created', entityType: 'order', entityId: orderId,
      details: { orderNumber, sessionId: input.sessionId, totalPaise: quote.totalPaise, discountBps: quote.discountBps, lines: quote.lines.length },
    });
    return getOrder(db, orderId);
  });
}

/** Staff-only order lifecycle. Cancelling returns stock to inventory. */
export function updateOrderStatus(db: Db, id: number, status: 'completed' | 'cancelled', actor: string): Order {
  return transaction(db, () => {
    const order = getOrder(db, id);
    if (order.status !== 'confirmed') throw new AppError('CONFLICT', `Order is already ${order.status}`);
    if (status === 'cancelled') for (const item of order.items) incrementStock(db, item.productId, item.quantity);
    db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), id);
    recordAudit(db, { actor, action: `order.${status}`, entityType: 'order', entityId: id, details: { orderNumber: order.orderNumber } });
    return getOrder(db, id);
  });
}
