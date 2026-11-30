import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock, Minus, Plus, Receipt } from 'lucide-react';
import type { ConversationSnapshot, LanguageCode, Order, Product, VoiceStatus } from '../../../shared/types';
import { formatBps, formatPaise } from '../../../shared/money';
import { QuoteSummary } from '../components/QuoteSummary';
import { Badge, Button, Card, Notice, Spinner } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import type { StoreInfo } from '../lib/hooks';
import { t } from '../lib/i18n';
import { navigate } from '../lib/router';
import { useCustomerSession } from '../lib/useCustomerSession';

export function OrderPage({ info }: { info: StoreInfo | null; voice: VoiceStatus | null }) {
  const session = useCustomerSession();
  const { snapshot, order } = session;
  const [products, setProducts] = useState<Map<number, Product>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ products: Product[] }>('/products').then((r) => setProducts(new Map(r.products.map((p) => [p.id, p])))).catch(() => {});
  }, [snapshot?.quote.subtotalPaise]);

  const lang: LanguageCode = snapshot?.session.customerLanguage ?? 'en-IN';
  const discount = useMemo(() => snapshot?.discountRequests[0] ?? null, [snapshot]);

  if (!session.creds) { navigate('/customer'); return null; }
  if (!snapshot) return <div className="flex h-full items-center justify-center"><Spinner className="h-8 w-8" /></div>;

  const quote = snapshot.quote;
  const setQty = async (productId: number, quantity: number) => {
    setError(null);
    try {
      const res = await api<{ snapshot: ConversationSnapshot }>(`/conversation/sessions/${snapshot.session.id}/cart`, { method: 'PUT', body: { productId, quantity }, as: 'customer' });
      session.setSnapshot(res.snapshot);
    } catch (e) { setError(errorMessage(e)); }
  };

  const confirm = async () => {
    setBusy(true); setError(null);
    try {
      const res = await api<{ order: Order }>('/orders', { body: { sessionId: snapshot.session.id, confirmed: true, expectedTotalPaise: quote.totalPaise }, as: 'customer' });
      session.setOrder(res.order);
      await session.refresh();
    } catch (e) {
      setError(errorMessage(e));
      if (e instanceof ApiError && e.code === 'PRICE_CHANGED') await session.refresh();
    } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <button type="button" onClick={() => navigate('/customer')} className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-ink-soft hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t('back', lang)}
      </button>

      {order ? (
        <Card className="overflow-hidden">
          <div className="bg-primary px-6 py-6 text-on-primary">
            <CheckCircle2 className="h-10 w-10" aria-hidden />
            <h1 className="mt-3 text-2xl font-bold">{t('orderConfirmed', lang)}</h1>
            <p className="mt-1 font-mono text-lg">{order.orderNumber}</p>
          </div>
          <div className="space-y-5 p-6">
            <div className="flex flex-wrap gap-2">
              <Badge tone="ok">Status: {order.status}</Badge>
              <Badge tone="warn">Payment: not paid</Badge>
              <Badge>{new Date(order.createdAt).toLocaleString('en-IN')}</Badge>
            </div>
            <QuoteSummary order={order} language={lang} products={products} />
            <Notice tone="info"><Receipt className="mr-1 inline h-4 w-4" aria-hidden />{t('payAtCounter', lang)} Samvok does not process payments.</Notice>
            <Button variant="secondary" className="w-full" onClick={async () => { await session.end(); navigate('/customer'); }}>{t('newCustomer', lang)}</Button>
          </div>
        </Card>
      ) : (
        <Card className="p-6">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-madder">{info?.store?.name}</p>
          <h1 className="mt-1 text-2xl font-bold">{t('yourOrder', lang)}</h1>
          <p className="mt-1 text-ink-soft">{t('confirmQuestion', lang)}</p>

          {quote.lines.length === 0 ? (
            <p className="mt-6 text-muted">Your order is empty. Go back and ask for a product.</p>
          ) : (
            <>
              <ul className="mt-5 space-y-2">
                {quote.lines.map((l) => (
                  <li key={l.productId} className="flex items-center justify-between gap-3 rounded-xl bg-ivory px-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{products.get(l.productId)?.names[lang] ?? l.name}</span>
                      <span className="text-sm text-muted">Size {l.size} · {formatPaise(l.unitPricePaise)} each · {l.inStock} in stock</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <button type="button" className="rounded-lg border border-line p-1.5 hover:bg-sand" aria-label={`Remove one ${l.name}`} onClick={() => setQty(l.productId, l.quantity - 1)}><Minus className="h-4 w-4" /></button>
                      <span className="w-8 text-center font-bold tabular-nums">{l.quantity}</span>
                      <button type="button" className="rounded-lg border border-line p-1.5 hover:bg-sand disabled:opacity-40" aria-label={`Add one ${l.name}`} disabled={l.quantity >= l.inStock} onClick={() => setQty(l.productId, l.quantity + 1)}><Plus className="h-4 w-4" /></button>
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-5 border-t border-line pt-4"><QuoteSummary quote={quote} language={lang} products={products} totalsOnly /></div>
              {discount?.status === 'pending' && <Notice tone="warn" className="mt-4"><Clock className="mr-1 inline h-4 w-4" aria-hidden />{t('discountPending', lang)}{discount.requestedBps ? ` (${formatBps(discount.requestedBps)})` : ''}.</Notice>}
              {discount?.status === 'rejected' && discount.note && <Notice tone="info" className="mt-4">Discount: {discount.note}</Notice>}
              {error && <Notice tone="bad" className="mt-4">{error}</Notice>}
              <Button
                variant="success"
                className="mt-6 w-full py-4 text-lg"
                disabled={busy || quote.problems.length > 0 || snapshot.session.status !== 'active'}
                onClick={confirm}
              >
                {busy ? <Spinner /> : <CheckCircle2 className="h-5 w-5" aria-hidden />}
                {t('confirm', lang)} · {formatPaise(quote.totalPaise)}
              </Button>
              <p className="mt-2 text-center text-xs text-muted">Confirming reserves the stock and creates an unpaid order. Payment is taken at the counter.</p>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
