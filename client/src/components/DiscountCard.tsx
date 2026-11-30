import { useState } from 'react';
import { BadgePercent, Check, X } from 'lucide-react';
import type { DiscountRequest, Quote } from '../../../shared/types';
import { formatBps, formatPaise } from '../../../shared/money';
import { api, errorMessage } from '../lib/api';
import { Badge, Button, Notice } from './ui';

/** One pending discount request. The server enforces the limit and role; this only collects the decision. */
export function DiscountCard({ request, maxBps, onDecided, canDecide = true }: { request: DiscountRequest; maxBps: number; onDecided: (q: Quote) => void; canDecide?: boolean }) {
  const requested = request.requestedBps;
  const overLimit = requested != null && requested > maxBps;
  const [pct, setPct] = useState(() => String(((requested != null && !overLimit ? requested : maxBps) / 100)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bps = Math.round(Number.parseFloat(pct || '0') * 100);
  const invalid = !Number.isFinite(bps) || bps < 1 || bps > maxBps || (requested != null && bps > requested);

  const decide = async (decision: 'approve' | 'reject') => {
    setBusy(true); setError(null);
    try {
      const res = await api<{ request: DiscountRequest; quote: Quote }>(`/discount-requests/${request.id}/decision`, {
        body: decision === 'approve' ? { decision, approvedBps: bps } : { decision },
        as: 'staff',
      });
      onDecided(res.quote);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="rounded-xl border-2 border-attention bg-attention-soft p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 font-bold"><BadgePercent className="h-4 w-4" aria-hidden /> Discount request #{request.id}</p>
          <p className="mt-0.5 text-sm text-ink-soft">
            Customer asked for {requested != null ? <strong>{formatBps(requested)}</strong> : 'a discount (no amount named)'} on {formatPaise(request.subtotalPaiseAtRequest)}
          </p>
        </div>
        <Badge tone="warn">Pending</Badge>
      </div>
      {overLimit && <Notice tone="bad" className="mt-3 text-xs">{formatBps(requested!)} is above your limit of {formatBps(maxBps)}. You can counter-offer up to {formatBps(maxBps)}.</Notice>}
      {!canDecide && <Notice tone="info" className="mt-3">Only the owner can decide discounts in this shop.</Notice>}
      {canDecide && <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex-1">
          <span className="mb-1 block text-xs font-semibold text-ink-soft">Approve (max {formatBps(maxBps)})</span>
          <div className="flex items-center rounded-lg border border-line bg-paper px-3">
            <input type="number" inputMode="decimal" min={0.5} step={0.5} max={maxBps / 100} value={pct} onChange={(e) => setPct(e.target.value)} className="w-full bg-transparent py-2 font-semibold outline-none" aria-label="Discount percent to approve" />
            <span className="text-muted">%</span>
          </div>
        </label>
        <Button variant="success" disabled={busy || invalid} onClick={() => decide('approve')}><Check className="h-4 w-4" aria-hidden />Approve</Button>
        <Button variant="danger" disabled={busy} onClick={() => decide('reject')}><X className="h-4 w-4" aria-hidden />Reject</Button>
      </div>}
      {!invalid && <p className="mt-2 text-xs text-muted">Customer saves {formatPaise(Math.floor((request.subtotalPaiseAtRequest * bps) / 10000))}</p>}
      {error && <Notice tone="bad" className="mt-3">{error}</Notice>}
    </div>
  );
}

