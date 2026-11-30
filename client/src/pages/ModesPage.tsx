import { ArrowRight, LayoutDashboard, Lock, MessagesSquare, Store } from 'lucide-react';
import { AppFooter, AppHeader } from '../components/AppHeader';
import { Badge, Notice } from '../components/ui';
import type { StoreInfo } from '../lib/hooks';
import { useStaff } from '../lib/hooks';
import { Link, useTitle } from '../lib/router';

const MODES = [
  {
    key: 'A', to: '/customer', icon: MessagesSquare, title: 'Customer mode', who: 'For shoppers. Put this screen facing the customer.',
    points: ['Choose your language', 'Ask by voice about products, stock, prices and sizes', 'Get suggestions within your budget', 'Review and confirm your order'],
    action: 'Open Customer mode', pin: false,
  },
  {
    key: 'B', to: '/shop', icon: Store, title: 'Shopkeeper mode', who: 'For the person at the counter.',
    points: ['See what the customer said in your language', 'Reply by voice', 'Look up products and stock', 'Approve discounts and manage orders'],
    action: 'Open Shopkeeper mode', pin: true,
  },
  {
    key: 'C', to: '/owner', icon: LayoutDashboard, title: 'Owner mode', who: 'For the shop owner.',
    points: ['Business dashboard from real records', 'Inventory, prices and stock', 'Employees and what they can do', 'Settings, policies and AI configuration'],
    action: 'Open Owner mode', pin: true,
  },
] as const;

export function ModesPage({ info }: { info: StoreInfo | null }) {
  useTitle('Choose a mode');
  const staff = useStaff();
  const setupRequired = !!info?.setup.setupRequired;
  return (
    <div className="flex min-h-full flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">
        <h1 className="text-4xl font-bold tracking-tight">Who is using Samvok right now?</h1>
        <p className="mt-3 max-w-2xl text-xl text-fg-soft">Pick the screen for the person holding this device. You can switch any time.</p>
        {staff && <p className="mt-3 text-fg-soft">Signed in on this device as <strong>{staff.name}</strong> ({staff.role}).</p>}

        {setupRequired && (
          <Notice tone="sam" className="mt-6 text-base">
            <p className="font-bold">This shop is not set up yet.</p>
            <p className="mt-1">The owner should start with a short setup: shop name, owner PIN, languages and products.</p>
            <Link to="/setup" className="mt-3 inline-flex min-h-12 items-center gap-2 rounded-lg bg-sam px-5 font-bold text-on-sam hover:bg-sam-strong">Start setup <ArrowRight className="h-5 w-5" aria-hidden /></Link>
          </Notice>
        )}

        <ul className="mt-8 grid gap-5 lg:grid-cols-3">
          {MODES.map(({ key, to, icon: Icon, title, who, points, action, pin }) => {
            const blocked = setupRequired && key !== 'C';
            return (
              <li key={key} className="flex flex-col rounded-xl border-2 border-line bg-surface p-6 focus-within:border-primary">
                <div className="flex items-center gap-3">
                  <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary-soft text-primary-ink"><Icon className="h-6 w-6" aria-hidden /></span>
                  <div>
                    <p className="font-mono text-sm font-bold text-muted">Mode {key}</p>
                    <h2 className="text-2xl font-bold">{title}</h2>
                  </div>
                </div>
                <p className="mt-3 text-lg text-fg-soft">{who}</p>
                <ul className="mt-4 flex-1 space-y-2">
                  {points.map((p) => <li key={p} className="flex gap-2 text-base"><span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-sam" />{p}</li>)}
                </ul>
                {pin && <p className="mt-4"><Badge tone="neutral"><Lock className="h-3.5 w-3.5" aria-hidden />{key === 'C' ? 'Owner PIN required' : 'Staff PIN required'}</Badge></p>}
                {blocked ? (
                  <p className="mt-5 rounded-lg bg-surface-2 px-4 py-3 text-fg-soft">Available after the owner finishes setup.</p>
                ) : (
                  <Link to={setupRequired && key === 'C' ? '/setup' : to} className="mt-5 inline-flex min-h-14 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-lg font-bold text-on-primary hover:bg-primary-strong">
                    {setupRequired && key === 'C' ? 'Set up the shop' : action} <ArrowRight className="h-5 w-5" aria-hidden />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </main>
      <AppFooter />
    </div>
  );
}
