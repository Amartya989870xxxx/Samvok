import { useState, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import type { LanguageCode, StoreSettings } from '../../../../shared/types';
import { LANGUAGES } from '../../../../shared/languages';
import { Button, Card, cx, Field, Input, Notice, Select } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';

export function Settings({ store, onSaved }: { store: StoreSettings; onSaved: () => void }) {
  const [f, setF] = useState({ ...store, maxDiscountPct: String(store.maxDiscountBps / 100), lowStock: String(store.lowStockThreshold) });
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault(); setMsg(null);
    try {
      await api('/store', {
        method: 'PATCH', as: 'staff',
        body: {
          name: f.name, tagline: f.tagline, address: f.address, phone: f.phone, openingHours: f.openingHours,
          shopkeeperLanguage: f.shopkeeperLanguage, defaultCustomerLanguage: f.defaultCustomerLanguage,
          maxDiscountBps: Math.round(Number.parseFloat(f.maxDiscountPct) * 100), lowStockThreshold: Number(f.lowStock),
          shopkeepersCanApproveDiscounts: f.shopkeepersCanApproveDiscounts,
        },
      });
      setMsg({ tone: 'ok', text: 'Saved.' }); onSaved();
    } catch (err) { setMsg({ tone: 'bad', text: errorMessage(err) }); }
  };
  const lang = (key: 'shopkeeperLanguage' | 'defaultCustomerLanguage') => (
    <Select value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value as LanguageCode })}>
      {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.nativeName} · {l.name}</option>)}
    </Select>
  );
  return (
    <form onSubmit={save} className="space-y-6">
      <Card className="grid gap-5 p-5 md:grid-cols-2">
        <h2 className="text-xl font-bold md:col-span-2">Business details</h2>
        <Field label="Shop name"><Input required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Short description"><Input maxLength={160} value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></Field>
        <Field label="Address"><Input maxLength={200} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="Phone"><Input maxLength={40} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Opening hours" hint="SAM uses these details to answer customers."><Input maxLength={120} value={f.openingHours} onChange={(e) => setF({ ...f, openingHours: e.target.value })} /></Field>
      </Card>
      <Card className="grid gap-5 p-5 md:grid-cols-2">
        <h2 className="text-xl font-bold md:col-span-2">Languages</h2>
        <Field label="Shopkeeper language" hint="Customer messages are translated into this.">{lang('shopkeeperLanguage')}</Field>
        <Field label="Main customer language" hint="Shown first on the customer screen.">{lang('defaultCustomerLanguage')}</Field>
      </Card>
      <Card className="grid gap-5 p-5 md:grid-cols-2">
        <h2 className="text-xl font-bold md:col-span-2">Discounts and stock</h2>
        <Field label="Largest discount allowed (%)" hint="The server refuses anything above this, whoever sends it. Up to 50%.">
          <Input type="number" min={0} max={50} step={0.5} value={f.maxDiscountPct} onChange={(e) => setF({ ...f, maxDiscountPct: e.target.value })} />
        </Field>
        <Field label="Low-stock warning at" hint="Items at or below this number are flagged.">
          <Input type="number" min={0} max={1000} value={f.lowStock} onChange={(e) => setF({ ...f, lowStock: e.target.value })} />
        </Field>
        <fieldset className="md:col-span-2">
          <legend className="mb-2 text-sm font-semibold">Who may approve discounts?</legend>
          <div className="flex flex-wrap gap-3">
            {[{ v: true, l: 'Owner and shopkeepers' }, { v: false, l: 'Only the owner' }].map((o) => (
              <label key={String(o.v)} className={cx('flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border-2 px-4', f.shopkeepersCanApproveDiscounts === o.v ? 'border-primary bg-primary-soft' : 'border-line')}>
                <input type="radio" name="approvers" checked={f.shopkeepersCanApproveDiscounts === o.v} onChange={() => setF({ ...f, shopkeepersCanApproveDiscounts: o.v })} className="h-5 w-5" />
                {o.l}
              </label>
            ))}
          </div>
        </fieldset>
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg"><Save className="h-5 w-5" aria-hidden />Save settings</Button>
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      </div>
    </form>
  );
}
