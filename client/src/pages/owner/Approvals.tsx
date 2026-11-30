import { useState } from 'react';
import type { DiscountRequest, StoreSettings } from '../../../../shared/types';
import { formatBps } from '../../../../shared/money';
import { DiscountCard } from '../../components/DiscountCard';
import { Card, Notice } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { usePolling } from '../../lib/hooks';

export function Approvals({ store }: { store: StoreSettings }) {
  const [pending, setPending] = useState<DiscountRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    try { setPending((await api<{ requests: DiscountRequest[] }>('/discount-requests?status=pending', { as: 'staff' })).requests); setError(null); }
    catch (e) { setError(errorMessage(e)); }
  };
  usePolling(load, 3000);
  return (
    <div className="space-y-4">
      <p className="text-fg-soft">Customers’ discount requests wait here and on the Shopkeeper screen. The limit is {formatBps(store.maxDiscountBps)}; {store.shopkeepersCanApproveDiscounts ? 'shopkeepers may also decide.' : 'only you can decide.'}</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {pending?.length === 0 && <Card className="p-8 text-center text-lg text-fg-soft">No discount requests are waiting.</Card>}
      {pending?.map((r) => <DiscountCard key={r.id} request={r} maxBps={store.maxDiscountBps} onDecided={() => void load()} />)}
      <Notice tone="info">Inventory changes prepared by SAM are confirmed inside the SAM panel by the owner who asked for them.</Notice>
    </div>
  );
}
