import { useEffect, useState } from 'react';
import type { AuditLogEntry } from '../../../../shared/types';
import { Card, Notice } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';

export function Activity() {
  const [entries, setEntries] = useState<AuditLogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<{ entries: AuditLogEntry[] }>('/audit-logs?limit=200', { as: 'staff' }).then((r) => setEntries(r.entries)).catch((e) => setError(errorMessage(e))); }, []);
  return (
    <Card className="p-5">
      <h2 className="text-xl font-bold">Activity log</h2>
      <p className="mt-1 text-fg-soft">Sign-ins, settings, price and stock changes, discounts, orders and SAM confirmations.</p>
      {error && <Notice tone="bad" className="mt-3">{error}</Notice>}
      <ol className="mt-3 divide-y divide-line text-sm">
        {entries?.map((e) => (
          <li key={e.id} className="grid gap-1 py-2 sm:grid-cols-[11rem_11rem_1fr]">
            <span className="tabular-nums text-muted">{new Date(e.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'medium' })}</span>
            <span className="font-semibold">{e.actor}</span>
            <span><code className="font-mono">{e.action}</code> <span className="text-muted">{e.entityType}{e.entityId ? ` #${e.entityId.slice(0, 8)}` : ''}</span></span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
