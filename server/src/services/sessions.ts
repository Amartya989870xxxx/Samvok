import crypto from 'node:crypto';
import type { Db } from '../db/connection';
import type {
  CartItem, ConversationFocus, ConversationMessage, MessageHandling, ConversationSession, Intent, LanguageCode, RenderedText, SessionStatus, Speaker,
} from '../../../shared/types';
import { AppError } from '../lib/errors';
import { randomToken, safeEqual, sha256 } from '../lib/crypto';
import { nowIso } from '../lib/time';
import { recordAudit } from './audit';
import { getProductsByIds } from './inventory';
import { getStoreSettings } from './store';

interface SessionRow {
  id: string; customer_token_hash: string; customer_language: string; shopkeeper_language: string;
  status: string; cart_json: string; focus_json: string; created_at: string; updated_at: string;
}

function mapSession(r: SessionRow): ConversationSession {
  return {
    id: r.id,
    customerLanguage: r.customer_language as LanguageCode,
    shopkeeperLanguage: r.shopkeeper_language as LanguageCode,
    status: r.status as SessionStatus,
    cart: JSON.parse(r.cart_json) as CartItem[],
    focus: JSON.parse(r.focus_json) as ConversationFocus,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createSession(db: Db, customerLanguage: LanguageCode): { session: ConversationSession; customerToken: string } {
  const id = crypto.randomUUID();
  const customerToken = randomToken();
  const store = getStoreSettings(db);
  const now = nowIso();
  db.prepare(
    `INSERT INTO conversation_sessions (id, customer_token_hash, customer_language, shopkeeper_language, status, cart_json, focus_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', '[]', '{}', ?, ?)`,
  ).run(id, sha256(customerToken), customerLanguage, store.shopkeeperLanguage, now, now);
  recordAudit(db, { actor: 'customer', action: 'conversation.started', entityType: 'conversation', entityId: id, details: { customerLanguage } });
  return { session: getSession(db, id), customerToken };
}

export function getSession(db: Db, id: string): ConversationSession {
  const row = db.prepare('SELECT * FROM conversation_sessions WHERE id = ?').get(id) as unknown as SessionRow | undefined;
  if (!row) throw new AppError('NOT_FOUND', 'Conversation not found');
  return mapSession(row);
}

export function verifyCustomerToken(db: Db, sessionId: string, token: string): boolean {
  const row = db.prepare('SELECT customer_token_hash FROM conversation_sessions WHERE id = ?').get(sessionId) as { customer_token_hash: string } | undefined;
  return !!row && safeEqual(sha256(token), row.customer_token_hash);
}

export function latestActiveSession(db: Db): ConversationSession | null {
  const row = db.prepare(`SELECT * FROM conversation_sessions WHERE status IN ('active', 'ordered') ORDER BY updated_at DESC LIMIT 1`).get() as unknown as SessionRow | undefined;
  return row ? mapSession(row) : null;
}

export function updateSession(
  db: Db,
  id: string,
  patch: Partial<Pick<ConversationSession, 'cart' | 'focus' | 'status' | 'customerLanguage' | 'shopkeeperLanguage'>>,
): ConversationSession {
  const s = { ...getSession(db, id), ...patch };
  db.prepare(
    `UPDATE conversation_sessions SET cart_json = ?, focus_json = ?, status = ?, customer_language = ?, shopkeeper_language = ?, updated_at = ? WHERE id = ?`,
  ).run(JSON.stringify(s.cart), JSON.stringify(s.focus), s.status, s.customerLanguage, s.shopkeeperLanguage, nowIso(), id);
  return getSession(db, id);
}

export function assertActive(session: ConversationSession): void {
  if (session.status !== 'active') throw new AppError('CONFLICT', 'This conversation has finished. Start a new one.');
}

export const MAX_LINE_QUANTITY = 50;

/** Sets a cart line to an absolute quantity (0 removes it) after validating stock against the database. */
export function setCartQuantity(db: Db, sessionId: string, productId: number, quantity: number): ConversationSession {
  const session = getSession(db, sessionId);
  assertActive(session);
  if (quantity === 0) {
    voidOpenDiscounts(db, sessionId);
    return updateSession(db, sessionId, { cart: session.cart.filter((c) => c.productId !== productId) });
  }
  if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > MAX_LINE_QUANTITY) {
    throw new AppError('VALIDATION_ERROR', `Quantity must be between 1 and ${MAX_LINE_QUANTITY}`);
  }
  const product = getProductsByIds(db, [productId]).get(productId);
  if (!product || !product.active) throw new AppError('NOT_FOUND', 'Product not available');
  if (quantity > product.stock) {
    throw new AppError('INSUFFICIENT_STOCK', `Only ${product.stock} of ${product.name} (${product.size}) in stock`, {
      productId, available: product.stock, requested: quantity,
    });
  }
  const exists = session.cart.some((c) => c.productId === productId);
  const cart = exists
    ? session.cart.map((c) => (c.productId === productId ? { productId, quantity } : c))
    : [...session.cart, { productId, quantity }];
  voidOpenDiscounts(db, sessionId);
  return updateSession(db, sessionId, { cart });
}

/**
 * A discount is agreed for a specific basket. If the basket changes, any pending or
 * approved-but-unused discount is voided so it cannot be stretched over new items.
 */
function voidOpenDiscounts(db: Db, sessionId: string): void {
  const res = db.prepare(
    `UPDATE discount_requests SET status = 'rejected', note = 'Cart changed after the discount was requested', decided_at = COALESCE(decided_at, ?)
     WHERE session_id = ? AND status IN ('pending', 'approved')`,
  ).run(nowIso(), sessionId);
  if (Number(res.changes) > 0) {
    recordAudit(db, { actor: 'system', action: 'discount.voided_cart_changed', entityType: 'conversation', entityId: sessionId, details: { count: Number(res.changes) } });
  }
}

/** Adds to (or increases) a cart line after validating the combined quantity against stock. */
export function addToCart(db: Db, sessionId: string, productId: number, quantity: number): ConversationSession {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new AppError('VALIDATION_ERROR', 'Quantity must be a positive whole number');
  const current = getSession(db, sessionId).cart.find((c) => c.productId === productId)?.quantity ?? 0;
  return setCartQuantity(db, sessionId, productId, current + quantity);
}

interface MessageRow {
  id: number; session_id: string; speaker: string; original_text: string; original_language: string;
  for_customer_json: string | null; for_shopkeeper_json: string | null; intent: string | null; product_ids_json: string; created_at: string;
  handling: string | null;
}

export interface NewMessage {
  sessionId: string;
  speaker: Speaker;
  original: { text: string; language: LanguageCode };
  forCustomer: RenderedText | null;
  forShopkeeper: RenderedText | null;
  intent: Intent | null;
  handling?: MessageHandling | null;
  productIds?: number[];
}

export function addMessage(db: Db, m: NewMessage): number {
  const res = db.prepare(
    `INSERT INTO conversation_messages (session_id, speaker, original_text, original_language, for_customer_json, for_shopkeeper_json, intent, product_ids_json, created_at, handling)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    m.sessionId, m.speaker, m.original.text, m.original.language,
    m.forCustomer ? JSON.stringify(m.forCustomer) : null,
    m.forShopkeeper ? JSON.stringify(m.forShopkeeper) : null,
    m.intent, JSON.stringify(m.productIds ?? []), nowIso(), m.handling ?? null,
  );
  db.prepare('UPDATE conversation_sessions SET updated_at = ? WHERE id = ?').run(nowIso(), m.sessionId);
  return Number(res.lastInsertRowid);
}

export function listMessages(db: Db, sessionId: string, afterId = 0): ConversationMessage[] {
  const rows = db.prepare('SELECT * FROM conversation_messages WHERE session_id = ? AND id > ? ORDER BY id').all(sessionId, afterId) as unknown as MessageRow[];
  const allIds = rows.flatMap((r) => JSON.parse(r.product_ids_json) as number[]);
  const products = getProductsByIds(db, allIds);
  return rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    speaker: r.speaker as Speaker,
    original: { text: r.original_text, language: r.original_language as LanguageCode },
    forCustomer: r.for_customer_json ? (JSON.parse(r.for_customer_json) as RenderedText) : null,
    forShopkeeper: r.for_shopkeeper_json ? (JSON.parse(r.for_shopkeeper_json) as RenderedText) : null,
    intent: r.intent as Intent | null,
    handling: (r.handling as MessageHandling | null) ?? null,
    products: (JSON.parse(r.product_ids_json) as number[]).map((id) => products.get(id)).filter((p) => !!p),
    createdAt: r.created_at,
  }));
}
