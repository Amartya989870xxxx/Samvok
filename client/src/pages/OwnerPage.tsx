import { useState, type FormEvent } from 'react';
import { LogOut, ShieldAlert } from 'lucide-react';
import type { AuthLoginResponse, ReasoningStatus, VoiceStatus } from '../../../shared/types';
import { AppHeader } from '../components/AppHeader';
import { PinLogin } from '../components/PinLogin';
import { OrdersPanel } from '../components/OrdersPanel';
import { Badge, Button, Card, cx, Field, Input, Notice, Spinner } from '../components/ui';
import { api, errorMessage, staffAuth } from '../lib/api';
import { useStaff, type StoreInfo } from '../lib/hooks';
import { Link, navigate, useRoute, useTitle } from '../lib/router';
import { Activity } from './owner/Activity';
import { AiVoice } from './owner/AiVoice';
import { Approvals } from './owner/Approvals';
import { Employees } from './owner/Employees';
import { Inventory } from './owner/Inventory';
import { Knowledge } from './owner/Knowledge';
import { Overview } from './owner/Overview';
import { Settings } from './owner/Settings';

const TABS = [
  ['overview', 'Overview'], ['inventory', 'Inventory'], ['orders', 'Orders'], ['approvals', 'Approvals'], ['employees', 'Employees'],
  ['knowledge', 'Policies & FAQs'], ['settings', 'Settings'], ['ai', 'AI & voice'], ['activity', 'Activity'],
] as const;
type Tab = (typeof TABS)[number][0];

export function logoutStaff() {
  api('/auth/logout', { method: 'POST', as: 'staff' }).catch(() => {});
  staffAuth.clear();
}

/** Shops from before accounts: replace the shared PIN with a personal owner account. */
function CreateOwnerAccount() {
  const [f, setF] = useState({ name: '', pin: '' });
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(null);
    try {
      const res = await api<AuthLoginResponse>('/setup/owner-account', { body: f, as: 'staff' });
      staffAuth.set(res.token, res.staff);
    } catch (err) { setError(errorMessage(err)); }
  };
  return (
    <Notice tone="warn" className="mb-6 text-base">
      <p className="flex items-center gap-2 font-bold"><ShieldAlert className="h-5 w-5" aria-hidden />This shop still uses the shared demo PIN.</p>
      <p className="mt-1">Create your personal owner account. After that, the shared PIN stops working on every device.</p>
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-3">
        <Field label="Your name"><Input required maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="New owner PIN (6–8 digits)"><Input required type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} /></Field>
        <Button type="submit" disabled={!f.name.trim() || !/^\d{6,8}$/.test(f.pin)}>Create owner account</Button>
      </form>
      {error && <p className="mt-2 font-semibold text-danger-ink">{error}</p>}
    </Notice>
  );
}

export function OwnerPage({ info, voice, reasoning, reload }: { info: StoreInfo | null; voice: VoiceStatus | null; reasoning: ReasoningStatus | null; reload: () => void }) {
  useTitle('Owner mode');
  const staff = useStaff();
  const { query } = useRoute();
  const tab = (TABS.find(([k]) => k === query.get('tab'))?.[0] ?? 'overview') as Tab;
  const welcome = query.get('welcome') === '1';

  if (!info) return <div className="flex h-full items-center justify-center"><Spinner className="h-8 w-8" /></div>;
  if (info.setup.setupRequired) {
    return (
      <div className="min-h-full"><AppHeader />
        <main className="mx-auto max-w-xl px-4 py-16 text-center">
          <h1 className="text-3xl font-bold">Let’s set up your shop first</h1>
          <p className="mt-3 text-lg text-fg-soft">Owner mode opens after a short setup that creates your owner account.</p>
          <Link to="/setup" className="mt-6 inline-flex min-h-14 items-center rounded-lg bg-sam px-6 text-lg font-bold text-on-sam">Start setup</Link>
        </main>
      </div>
    );
  }
  if (!staff) return <PinLogin title="Owner mode" need="owner" demoAuth={info.demoAuth} />;
  if (staff.role !== 'owner') {
    return (
      <div className="min-h-full"><AppHeader />
        <main className="mx-auto max-w-xl px-4 py-16">
          <Card className="p-6">
            <h1 className="text-2xl font-bold">Owner mode needs the owner’s PIN</h1>
            <p className="mt-2 text-lg text-fg-soft">You are signed in as {staff.name} (shopkeeper). Shopkeepers can use the counter screen, orders and discount approvals.</p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link to="/shop" className="inline-flex min-h-12 items-center rounded-lg bg-primary px-5 font-semibold text-on-primary">Go to Shopkeeper mode</Link>
              <Button variant="secondary" onClick={logoutStaff}>Sign out and use the owner PIN</Button>
            </div>
          </Card>
        </main>
      </div>
    );
  }
  const store = info.store!;
  return (
    <div className="min-h-full">
      <AppHeader
        context={<div><p className="font-bold leading-tight">{store.name}</p><p className="text-sm text-muted">Owner mode</p></div>}
        right={<>
          <Badge tone="sam" className="hidden sm:inline-flex">{staff.name}</Badge>
          <Button variant="ghost" onClick={logoutStaff} aria-label="Sign out"><LogOut className="h-5 w-5" aria-hidden /><span className="hidden md:inline">Sign out</span></Button>
        </>}
      />
      <nav aria-label="Owner sections" className="border-b border-line bg-surface">
        <ul className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 sm:px-6">
          {TABS.map(([id, label]) => (
            <li key={id}>
              <a href={`/owner?tab=${id}`} onClick={(e) => { e.preventDefault(); navigate(`/owner?tab=${id}`, { replace: true }); }} aria-current={tab === id ? 'page' : undefined}
                className={cx('inline-flex min-h-12 items-center whitespace-nowrap border-b-4 px-3 font-semibold', tab === id ? 'border-sam text-fg' : 'border-transparent text-muted hover:text-fg')}>
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <main className="mx-auto max-w-6xl px-4 py-6 pb-28 sm:px-6">
        {staff.legacy && <CreateOwnerAccount />}
        {welcome && tab === 'overview' && <Notice tone="ok" className="mb-6 text-base"><strong>Your shop is ready.</strong> Next: check Inventory, then open Customer mode on the counter tablet. Tap Talk to SAM if you need help.</Notice>}
        <h1 className="sr-only">{TABS.find(([k]) => k === tab)![1]}</h1>
        {tab === 'overview' && <Overview />}
        {tab === 'inventory' && <Inventory lowStockThreshold={store.lowStockThreshold} />}
        {tab === 'orders' && <OrdersPanel initialFilter="today" />}
        {tab === 'approvals' && <Approvals store={store} />}
        {tab === 'employees' && <Employees />}
        {tab === 'knowledge' && <Knowledge />}
        {tab === 'settings' && <Settings store={store} onSaved={reload} />}
        {tab === 'ai' && <AiVoice voice={voice} reasoning={reasoning} store={store} onSaved={reload} />}
        {tab === 'activity' && <Activity />}
      </main>
    </div>
  );
}
