import { describe, expect, it } from 'vitest';
import { discountAmount, formatBps, formatPaise } from '../../shared/money';
import { openTestDatabase } from './fixtures/demoStore';
import { buildQuote } from '../src/services/pricing';
import { productId } from './helpers';

describe('money helpers', () => {
  it('formats paise with Indian grouping', () => {
    expect(formatPaise(80000)).toBe('₹800');
    expect(formatPaise(120000)).toBe('₹1,200');
    expect(formatPaise(12345678)).toBe('₹1,23,456.78');
    expect(formatPaise(149900)).toBe('₹1,499');
  });

  it('computes discounts in integer paise, rounding down', () => {
    expect(discountAmount(160000, 1000)).toBe(16000);
    expect(discountAmount(149900, 750)).toBe(11242); // 11242.5 -> 11242
    expect(discountAmount(0, 1000)).toBe(0);
    expect(() => discountAmount(100.5, 100)).toThrow();
    expect(() => discountAmount(100, 10001)).toThrow();
    expect(formatBps(1000)).toBe('10%');
    expect(formatBps(750)).toBe('7.50%');
  });
});

describe('buildQuote', () => {
  const db = openTestDatabase();
  const blueL = productId(db, 'SHIR-BLU-L');
  const trousersL = productId(db, 'TROU-BLA-L');

  it('prices a cart from database prices', () => {
    const q = buildQuote(db, [{ productId: blueL, quantity: 2 }, { productId: trousersL, quantity: 1 }]);
    expect(q.subtotalPaise).toBe(2 * 80000 + 120000);
    expect(q.totalPaise).toBe(280000);
    expect(q.discountPaise).toBe(0);
    expect(q.problems).toEqual([]);
    expect(q.lines.every((l) => Number.isInteger(l.lineTotalPaise))).toBe(true);
  });

  it('applies a discount and keeps total = subtotal - discount', () => {
    const q = buildQuote(db, [{ productId: blueL, quantity: 2 }, { productId: trousersL, quantity: 1 }], { bps: 1000, requestId: 7 });
    expect(q.discountPaise).toBe(28000);
    expect(q.totalPaise).toBe(252000);
    expect(q.discountRequestId).toBe(7);
  });

  it('flags quantities beyond stock', () => {
    const q = buildQuote(db, [{ productId: blueL, quantity: 6 }]); // only 5 L in stock
    expect(q.problems[0]).toMatch(/Only 5/);
  });

  it('an empty cart has no discount', () => {
    const q = buildQuote(db, [], { bps: 1000, requestId: 1 });
    expect(q).toMatchObject({ subtotalPaise: 0, discountBps: 0, discountPaise: 0, totalPaise: 0, discountRequestId: null });
  });
});
