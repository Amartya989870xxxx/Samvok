/** All money in Samvok is integer paise. Percentages are integer basis points (1% = 100 bps). */

export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

/** Format paise as an Indian-grouped rupee string, e.g. 120000 -> "₹1,200". */
export function formatPaise(paise: number): string {
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const grouped = rupees.toLocaleString('en-IN');
  return `${negative ? '-' : ''}₹${grouped}${rem ? '.' + String(rem).padStart(2, '0') : ''}`;
}

export function formatBps(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2)}%`;
}

/** Discount amount in paise for a subtotal; always rounds down in the customer's disfavour by < 1 paisa. */
export function discountAmount(subtotalPaise: number, discountBps: number): number {
  if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise < 0) throw new Error('subtotal must be a non-negative integer');
  if (!Number.isSafeInteger(discountBps) || discountBps < 0 || discountBps > 10_000) throw new Error('discount must be 0–10000 bps');
  return Math.floor((subtotalPaise * discountBps) / 10_000);
}
