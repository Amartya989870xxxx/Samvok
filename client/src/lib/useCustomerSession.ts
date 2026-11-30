import { useCallback, useState } from 'react';
import type { ConversationSnapshot, LanguageCode, Order } from '../../../shared/types';
import { api, ApiError, customerAuth } from './api';
import { usePolling } from './hooks';

export function useCustomerSession() {
  const [creds, setCreds] = useState(customerAuth.get());
  const [snapshot, setSnapshot] = useState<ConversationSnapshot | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const c = customerAuth.get();
    if (!c) return;
    try {
      const res = await api<{ snapshot: ConversationSnapshot; order: Order | null }>(`/conversation/sessions/${c.sessionId}`, { as: 'customer' });
      setSnapshot(res.snapshot);
      setOrder(res.order);
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) { customerAuth.clear(); setCreds(null); setSnapshot(null); }
      else setError(e instanceof Error ? e.message : 'Connection problem');
    }
  }, []);

  usePolling(refresh, 2000, [creds?.sessionId]);

  const start = async (customerLanguage: LanguageCode) => {
    const res = await api<{ customerToken: string; snapshot: ConversationSnapshot }>('/conversation/sessions', { body: { customerLanguage } });
    const c = { sessionId: res.snapshot.session.id, token: res.customerToken };
    customerAuth.set(c);
    setCreds(c);
    setSnapshot(res.snapshot);
    setOrder(null);
    return res.snapshot;
  };

  const end = async () => {
    const c = customerAuth.get();
    if (c) { try { await api(`/conversation/sessions/${c.sessionId}/close`, { method: 'POST', as: 'customer' }); } catch { /* already closed */ } }
    customerAuth.clear();
    setCreds(null);
    setSnapshot(null);
    setOrder(null);
  };

  return { creds, snapshot, setSnapshot, order, setOrder, error, refresh, start, end };
}
