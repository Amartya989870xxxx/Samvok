import { useEffect, useState, type FormEvent } from 'react';
import { Check, Minus, UserPlus } from 'lucide-react';
import type { StaffAccount, StaffRole } from '../../../../shared/types';
import { Badge, Button, Card, Field, Input, Notice, Select } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { useStaff } from '../../lib/hooks';

interface Permission { action: string; owner: boolean; shopkeeper: boolean | string }

function AccountRow({ a, onChanged, isMe }: { a: StaffAccount; onChanged: () => void; isMe: boolean }) {
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const patch = async (body: Record<string, unknown>, done: string) => {
    setMsg(null);
    try { await api(`/staff-accounts/${a.id}`, { method: 'PATCH', body, as: 'staff' }); setMsg({ tone: 'ok', text: done }); setPin(''); onChanged(); }
    catch (e) { setMsg({ tone: 'bad', text: errorMessage(e) }); }
  };
  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-semibold">{a.name}</span>
        <Badge tone={a.role === 'owner' ? 'sam' : 'info'}>{a.role === 'owner' ? 'Owner' : 'Shopkeeper'}</Badge>
        {!a.active && <Badge tone="bad">Deactivated</Badge>}
        {isMe && <Badge tone="neutral">You</Badge>}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="New PIN" className="w-40"><Input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></Field>
        <Button variant="secondary" disabled={!/^\d{4,8}$/.test(pin)} onClick={() => void patch({ pin }, 'PIN changed. They must sign in again.')}>Change PIN</Button>
        <Button variant={a.active ? 'danger' : 'secondary'} onClick={() => void patch({ active: !a.active }, a.active ? 'Deactivated and signed out.' : 'Reactivated.')}>{a.active ? 'Deactivate' : 'Reactivate'}</Button>
      </div>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
    </li>
  );
}

export function Employees() {
  const me = useStaff();
  const [accounts, setAccounts] = useState<StaffAccount[] | null>(null);
  const [perms, setPerms] = useState<Permission[]>([]);
  const [form, setForm] = useState<{ name: string; role: StaffRole; pin: string }>({ name: '', role: 'shopkeeper', pin: '' });
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const load = () => api<{ accounts: StaffAccount[] }>('/staff-accounts', { as: 'staff' }).then((r) => setAccounts(r.accounts)).catch((e) => setMsg({ tone: 'bad', text: errorMessage(e) }));
  useEffect(() => { load(); api<{ permissions: Permission[] }>('/permissions').then((r) => setPerms(r.permissions)).catch(() => {}); }, []);

  const add = async (e: FormEvent) => {
    e.preventDefault(); setMsg(null);
    try { await api('/staff-accounts', { body: form, as: 'staff' }); setMsg({ tone: 'ok', text: `${form.name} can now sign in with their PIN.` }); setForm({ name: '', role: 'shopkeeper', pin: '' }); load(); }
    catch (err) { setMsg({ tone: 'bad', text: errorMessage(err) }); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <div className="space-y-6">
        <Card className="p-5">
          <h2 className="text-xl font-bold">People</h2>
          {me?.legacy && <Notice tone="warn" className="mt-3">You are signed in with the shared demo PIN. Create your own owner account below; the shared PIN then stops working.</Notice>}
          {accounts?.length === 0 && <p className="mt-3 text-fg-soft">No accounts yet.</p>}
          <ul className="divide-y divide-line">{accounts?.map((a) => <AccountRow key={a.id} a={a} onChanged={load} isMe={me?.accountId === a.id} />)}</ul>
        </Card>
        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-xl font-bold"><UserPlus className="h-5 w-5" aria-hidden />Add a person</h2>
          <form onSubmit={add} className="mt-4 grid gap-4 sm:grid-cols-3">
            <Field label="Name" className="sm:col-span-3"><Input required maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Role"><Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as StaffRole })}><option value="shopkeeper">Shopkeeper</option><option value="owner">Owner</option></Select></Field>
            <Field label={form.role === 'owner' ? 'PIN (6–8 digits)' : 'PIN (4–8 digits)'}><Input required type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '') })} /></Field>
            <div className="flex items-end"><Button type="submit" className="w-full" disabled={!form.name.trim() || !(form.role === 'owner' ? /^\d{6,8}$/ : /^\d{4,8}$/).test(form.pin)}>Add</Button></div>
          </form>
          {msg && <Notice tone={msg.tone} className="mt-4">{msg.text}</Notice>}
        </Card>
      </div>
      <Card className="h-fit p-5">
        <h2 className="text-xl font-bold">What each role can do</h2>
        <p className="mt-1 text-fg-soft">The server checks these on every request. Voice never grants a permission.</p>
        <table className="mt-4 w-full">
          <thead><tr className="border-b border-line text-left text-sm text-muted"><th className="pb-2 font-semibold">Action</th><th className="pb-2 text-center font-semibold">Owner</th><th className="pb-2 text-center font-semibold">Shopkeeper</th></tr></thead>
          <tbody>
            {perms.map((p) => (
              <tr key={p.action} className="border-b border-line">
                <td className="py-2.5 pr-2">{p.action}</td>
                <td className="text-center">{p.owner ? <Check className="mx-auto h-5 w-5 text-primary-ink" aria-label="Yes" /> : <Minus className="mx-auto h-5 w-5 text-muted" aria-label="No" />}</td>
                <td className="text-center text-sm">{p.shopkeeper === true ? <Check className="mx-auto h-5 w-5 text-primary-ink" aria-label="Yes" /> : p.shopkeeper === false ? <Minus className="mx-auto h-5 w-5 text-muted" aria-label="No" /> : <span className="font-semibold text-attention-ink">{p.shopkeeper}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
