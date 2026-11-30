import { describe, expect, it } from 'vitest';
import { openTestDatabase } from './fixtures/demoStore';
import { decideDiscount, listDiscountRequests, requestDiscount } from '../src/services/discounts';
import { createOrder, quoteForSession } from '../src/services/orders';
import { addToCart, createSession } from '../src/services/sessions';
import { updateStoreSettings } from '../src/services/store';
import { productId } from './helpers';

function setup() {
  const db = openTestDatabase(); // max discount seeded at 10%
  const { session } = createSession(db, 'ta-IN');
  addToCart(db, session.id, productId(db, 'SHIR-BLU-L'), 2); // ₹1,600
  return { db, sessionId: session.id };
}

describe('discount enforcement', () => {
  it('requires items in the cart', () => {
    const db = openTestDatabase();
    const { session } = createSession(db, 'ta-IN');
    expect(() => requestDiscount(db, session.id, 1000)).toThrow(/Add items/);
  });

  it('a request alone does not change the price', () => {
    const { db, sessionId } = setup();
    requestDiscount(db, sessionId, 1000);
    expect(quoteForSession(db, sessionId).totalPaise).toBe(160000);
  });

  it('is idempotent while a request is pending', () => {
    const { db, sessionId } = setup();
    const a = requestDiscount(db, sessionId, 1000);
    const b = requestDiscount(db, sessionId, 2000);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.request.id).toBe(a.request.id);
  });

  it('approves within the configured maximum and applies it to the quote', () => {
    const { db, sessionId } = setup();
    const { request } = requestDiscount(db, sessionId, 1000);
    const decided = decideDiscount(db, request.id, { decision: 'approve' }, 'owner');
    expect(decided).toMatchObject({ status: 'approved', approvedBps: 1000, maxDiscountBpsAtDecision: 1000 });
    const q = quoteForSession(db, sessionId);
    expect(q).toMatchObject({ subtotalPaise: 160000, discountBps: 1000, discountPaise: 16000, totalPaise: 144000 });
  });

  it('blocks approvals above the configured maximum', () => {
    const { db, sessionId } = setup();
    const { request } = requestDiscount(db, sessionId, 2500);
    expect(() => decideDiscount(db, request.id, { decision: 'approve' }, 'owner')).toThrow(/exceeds the store maximum of 10%/);
    expect(listDiscountRequests(db, { sessionId })[0]!.status).toBe('pending');
    // Shopkeeper can counter-offer within the limit
    expect(decideDiscount(db, request.id, { decision: 'approve', approvedBps: 1000 }, 'owner').approvedBps).toBe(1000);
  });

  it('cannot approve more than the customer asked for', () => {
    const { db, sessionId } = setup();
    const { request } = requestDiscount(db, sessionId, 500);
    expect(() => decideDiscount(db, request.id, { decision: 'approve', approvedBps: 800 }, 'owner')).toThrow(/more than the customer asked/);
  });

  it('needs an explicit amount when the customer did not name one', () => {
    const { db, sessionId } = setup();
    const { request } = requestDiscount(db, sessionId, null);
    expect(() => decideDiscount(db, request.id, { decision: 'approve' }, 'owner')).toThrow(/Choose a discount/);
    expect(decideDiscount(db, request.id, { decision: 'approve', approvedBps: 500 }, 'owner').approvedBps).toBe(500);
  });

  it('rejection leaves the price unchanged and decisions are final', () => {
    const { db, sessionId } = setup();
    const { request } = requestDiscount(db, sessionId, 1000);
    decideDiscount(db, request.id, { decision: 'reject', note: 'Festive prices already' }, 'owner');
    expect(quoteForSession(db, sessionId).totalPaise).toBe(160000);
    expect(() => decideDiscount(db, request.id, { decision: 'approve' }, 'owner')).toThrow(/already rejected/);
  });

  it('respects a lowered maximum after approval (defence in depth)', () => {
    const { db, sessionId } = setup();
    const { request } = requestDiscount(db, sessionId, 1000);
    decideDiscount(db, request.id, { decision: 'approve' }, 'owner');
    updateStoreSettings(db, { maxDiscountBps: 500 }, 'owner');
    expect(quoteForSession(db, sessionId).discountBps).toBe(500);
  });

  it('voids an approved discount if the cart changes afterwards', () => {
    const { db, sessionId } = setup();
    const { request } = requestDiscount(db, sessionId, 1000);
    decideDiscount(db, request.id, { decision: 'approve' }, 'owner');
    addToCart(db, sessionId, productId(db, 'TROU-BLA-L'), 1);
    const q = quoteForSession(db, sessionId);
    expect(q.discountBps).toBe(0);
    expect(listDiscountRequests(db, { sessionId })[0]!.status).toBe('rejected');
  });

  it('a discount is consumed by exactly one order', () => {
    const { db, sessionId } = setup();
    const { request } = requestDiscount(db, sessionId, 1000);
    decideDiscount(db, request.id, { decision: 'approve' }, 'owner');
    const order = createOrder(db, { sessionId, confirmed: true, expectedTotalPaise: 144000 });
    expect(order).toMatchObject({ discountBps: 1000, discountPaise: 16000, totalPaise: 144000, discountRequestId: request.id, paymentStatus: 'unpaid' });
    expect(listDiscountRequests(db, { sessionId })[0]!.status).toBe('used');
  });

  it('the store cannot be configured above the 50% ceiling', () => {
    const db = openTestDatabase();
    expect(() => updateStoreSettings(db, { maxDiscountBps: 6000 }, 'owner')).toThrow(/between 0% and 50%/);
  });
});
