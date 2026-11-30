import type { Db } from '../db/connection';
import type { CartItem, Quote, QuoteLine } from '../../../shared/types';
import { discountAmount } from '../../../shared/money';
import { getProductsByIds } from './inventory';

/**
 * Builds a price quote for a cart purely from database prices. Client-supplied
 * prices are never accepted anywhere in Samvok.
 */
export function buildQuote(db: Db, cart: CartItem[], discount: { bps: number; requestId: number | null } = { bps: 0, requestId: null }): Quote {
  const products = getProductsByIds(db, cart.map((c) => c.productId));
  const lines: QuoteLine[] = [];
  const problems: string[] = [];
  for (const item of cart) {
    const p = products.get(item.productId);
    if (!p) { problems.push(`Product ${item.productId} no longer exists`); continue; }
    if (!p.active) problems.push(`${p.name} (${p.size}) is no longer sold`);
    if (item.quantity > p.stock) problems.push(`Only ${p.stock} of ${p.name} (${p.size}) in stock`);
    lines.push({
      productId: p.id, sku: p.sku, name: p.name, colour: p.colour, size: p.size,
      quantity: item.quantity, unitPricePaise: p.pricePaise, lineTotalPaise: p.pricePaise * item.quantity, inStock: p.stock,
    });
  }
  const subtotalPaise = lines.reduce((sum, l) => sum + l.lineTotalPaise, 0);
  const discountBps = subtotalPaise > 0 ? discount.bps : 0;
  const discountPaise = discountAmount(subtotalPaise, discountBps);
  return {
    lines,
    subtotalPaise,
    discountBps,
    discountPaise,
    totalPaise: subtotalPaise - discountPaise,
    discountRequestId: discountBps > 0 ? discount.requestId : null,
    problems,
  };
}
