import { useEffect, useState } from 'react';
import { Check, PackageOpen, RotateCcw } from 'lucide-react';
import type { Order } from '../../../shared/types';
import { formatPaise } from '../../../shared/money';
import { api, errorMessage } from '../lib/api';
import { QuoteSummary } from './QuoteSummary';
import { Badge, Button, Card, cx, Notice, Spinner } from './ui';

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();

/** Order list for staff: hand over or cancel (cancel puts stock back and asks for confirmation first). */
export function OrdersPanel({ compact = false, initialFilter = 'today' }: { compact?: boolean; initialFilter?: 'today' | 'open' | 'all' }) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [filter, setFilter] = useState(initialFilter);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<number | null>(null);
  const load = () => api<{ orders: Order[] }>('/orders', { as: 'staff' }).then((r) => { setOrders(r.orders); setError(null); }).catch((e) => setError(errorMessage(e)));
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, []);

  const setStatus = async (id: number, status: 'completed' | 'cancelled') => {
    try { await api(`/orders/${id}/status`, { method: 'PATCH', body: { status }, as: 'staff' }); setConfirming(null); load(); }
    catch (e) { setError(errorMessage(e)); }
  };

  const shown = (orders ?? []).filter((o) => filter === 'all' || (filter === 'open' ? o.status === 'confirmed' : isToday(o.createdAt)));
  const filters = [['today', 'Today'], ['open', 'Waiting to hand over'], ['all', 'All']] as const;

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Show orders" className="flex flex-wrap gap-2">
        {filters.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
            className={cx('min-h-11 rounded-lg border-2 px-4 font-semibold', filter === k ? 'border-primary bg-primary-soft text-primary-ink' : 'border-line hover:border-primary/60')}>{l}</button>
        ))}
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {orders === null && !error && <Spinner />}
      {orders !== null && shown.length === 0 && (
        <Card className="flex flex-col items-center gap-2 p-8 text-center">
          <PackageOpen className="h-8 w-8 text-muted" aria-hidden />
          <p className="text-lg font-semibold">{filter === 'today' ? 'No orders today yet.' : filter === 'open' ? 'Nothing waiting to be handed over.' : 'No orders yet.'}</p>
          <p className="text-fg-soft">Orders appear here when a customer confirms their basket on the customer screen.</p>
        </Card>
      )}
      {shown.map((o) => (
        <Card key={o.id} className="p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h3 className="font-mono text-lg font-bold">{o.orderNumber}</h3>
            <Badge tone={o.status === 'confirmed' ? 'warn' : o.status === 'completed' ? 'ok' : 'bad'}>{o.status === 'confirmed' ? 'To hand over' : o.status === 'completed' ? 'Handed over' : 'Cancelled'}</Badge>
            {o.status !== 'cancelled' && <Badge tone="neutral">Unpaid · pay at counter</Badge>}
            <span className="text-sm text-muted">{new Date(o.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
            <span className="ml-auto text-xl font-bold tabular-nums">{formatPaise(o.totalPaise)}</span>
          </div>
          {!compact && <QuoteSummary order={o} compact />}
          {o.status === 'confirmed' && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => void setStatus(o.id, 'completed')}><Check className="h-5 w-5" aria-hidden />Mark handed over</Button>
              {confirming === o.id ? (
                <>
                  <Button variant="danger" onClick={() => void setStatus(o.id, 'cancelled')}><RotateCcw className="h-5 w-5" aria-hidden />Yes, cancel and restock</Button>
                  <Button variant="secondary" onClick={() => setConfirming(null)}>Keep order</Button>
                </>
              ) : (
                <Button variant="secondary" onClick={() => setConfirming(o.id)}>Cancel order…</Button>
              )}
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}
