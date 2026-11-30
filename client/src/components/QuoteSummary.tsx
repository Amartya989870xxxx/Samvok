import type { LanguageCode, Order, Product, Quote } from '../../../shared/types';
import { formatBps, formatPaise } from '../../../shared/money';
import { cx } from './ui';

interface Line { key: string | number; name: string; detail: string; quantity: number; unitPricePaise: number; lineTotalPaise: number }

export function QuoteSummary({ quote, order, compact, language, products, totalsOnly }: {
  quote?: Quote; order?: Order; compact?: boolean; language?: LanguageCode; products?: Map<number, Product>; totalsOnly?: boolean;
}) {
  const src = order ?? quote;
  if (!src) return null;
  const lines: Line[] = (order ? order.items : quote!.lines).map((l) => {
    const p = products?.get(l.productId);
    return {
      key: l.productId,
      name: (language && p?.names[language]) || l.name,
      detail: `${l.colour} · size ${l.size}`,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      lineTotalPaise: l.lineTotalPaise,
    };
  });
  if (lines.length === 0) return <p className="text-sm text-muted">No items yet.</p>;
  return (
    <div className={cx(compact ? 'text-sm' : 'text-base')}>
      {!totalsOnly && <table className="w-full">
        <thead className="sr-only"><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key} className="border-b border-line/70 last:border-0">
              <td className="py-2 pr-2">
                <p className="font-semibold">{l.name}</p>
                <p className="text-xs capitalize text-muted">{l.detail}</p>
              </td>
              <td className="whitespace-nowrap py-2 text-right text-muted">{l.quantity} × {formatPaise(l.unitPricePaise)}</td>
              <td className="whitespace-nowrap py-2 pl-3 text-right font-semibold tabular-nums">{formatPaise(l.lineTotalPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>}
      <dl className={cx('space-y-1 tabular-nums', !totalsOnly && 'mt-3 border-t border-line pt-3')}>
        <div className="flex justify-between text-muted"><dt>Subtotal</dt><dd>{formatPaise(src.subtotalPaise)}</dd></div>
        {src.discountBps > 0 && (
          <div className="flex justify-between font-semibold text-peacock"><dt>Approved discount ({formatBps(src.discountBps)})</dt><dd>−{formatPaise(src.discountPaise)}</dd></div>
        )}
        <div className={cx('flex justify-between font-bold', compact ? 'text-base' : 'text-2xl')}><dt>Total</dt><dd>{formatPaise(src.totalPaise)}</dd></div>
      </dl>
      {quote && quote.problems.length > 0 && (
        <ul className="mt-2 list-inside list-disc text-sm text-madder">{quote.problems.map((p) => <li key={p}>{p}</li>)}</ul>
      )}
    </div>
  );
}
