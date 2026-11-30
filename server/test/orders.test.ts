import { describe, expect, it } from 'vitest';
import { openTestDatabase } from './fixtures/demoStore';
import { createOrder, updateOrderStatus } from '../src/services/orders';
import { addToCart, createSession, getSession } from '../src/services/sessions';
import { updateProduct } from '../src/services/inventory';
import { productId, stockOf } from './helpers';

describe('orders', () => {
  it('requires explicit confirmation', () => {
    const db = openTestDatabase();
    const { session } = createSession(db, 'en-IN');
    addToCart(db, session.id, productId(db, 'SHIR-BLU-L'), 1);
    expect(() => createOrder(db, { sessionId: session.id, confirmed: false, expectedTotalPaise: 80000 })).toThrow(/explicitly confirm/);
    expect(stockOf(db, 'SHIR-BLU-L')).toBe(5);
  });

  it('rejects when the price changed since the customer confirmed', () => {
    const db = openTestDatabase();
    const { session } = createSession(db, 'en-IN');
    const id = productId(db, 'SHIR-BLU-L');
    addToCart(db, session.id, id, 1);
    updateProduct(db, id, { pricePaise: 85000 }, 'owner');
    expect(() => createOrder(db, { sessionId: session.id, confirmed: true, expectedTotalPaise: 80000 })).toThrow(/now ₹850/);
  });

  it('rejects when stock ran out after adding to cart, without partial decrements', () => {
    const db = openTestDatabase();
    const { session } = createSession(db, 'en-IN');
    const m = productId(db, 'SHIR-BLU-M');
    const xl = productId(db, 'SHIR-BLU-XL');
    addToCart(db, session.id, m, 2);
    addToCart(db, session.id, xl, 3);
    updateProduct(db, xl, { stock: 1 }, 'owner'); // someone else bought them
    expect(() => createOrder(db, { sessionId: session.id, confirmed: true, expectedTotalPaise: 400000 })).toThrow(/Only 1/);
    expect(stockOf(db, 'SHIR-BLU-M')).toBe(8);
  });

  it('creates an unpaid order, snapshots prices, decrements stock and closes the conversation', () => {
    const db = openTestDatabase();
    const { session } = createSession(db, 'en-IN');
    const id = productId(db, 'SHIR-BLU-L');
    addToCart(db, session.id, id, 2);
    const order = createOrder(db, { sessionId: session.id, confirmed: true, expectedTotalPaise: 160000 });
    expect(order.orderNumber).toMatch(/^SV-\d{8}-0001$/);
    expect(order).toMatchObject({ status: 'confirmed', paymentStatus: 'unpaid', totalPaise: 160000 });
    expect(order.items[0]).toMatchObject({ quantity: 2, unitPricePaise: 80000, lineTotalPaise: 160000 });
    expect(stockOf(db, 'SHIR-BLU-L')).toBe(3);
    expect(getSession(db, session.id).status).toBe('ordered');
    expect(() => createOrder(db, { sessionId: session.id, confirmed: true, expectedTotalPaise: 160000 })).toThrow(/finished/);
    // Later price changes do not alter the stored order
    updateProduct(db, id, { pricePaise: 99900 }, 'owner');
    const cancelled = updateOrderStatus(db, order.id, 'cancelled', 'owner');
    expect(cancelled.items[0]!.unitPricePaise).toBe(80000);
    expect(stockOf(db, 'SHIR-BLU-L')).toBe(5); // restocked
    expect(() => updateOrderStatus(db, order.id, 'completed', 'owner')).toThrow(/already cancelled/);
  });
});
