import { useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Pencil, Trash2 } from 'lucide-react';
import { Badge, Button, Card, Field, Input, Notice, Select, TextArea } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';

interface Doc { id: number; kind: 'policy' | 'faq' | 'info'; title: string; body: string; active: boolean; updatedAt: string }
const KIND_LABEL = { policy: 'Policy', faq: 'FAQ', info: 'Shop information' } as const;
const blank = { kind: 'policy' as Doc['kind'], title: '', body: '' };

export function Knowledge() {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [form, setForm] = useState<{ id?: number; kind: Doc['kind']; title: string; body: string }>(blank);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const load = () => api<{ docs: Doc[] }>('/knowledge', { as: 'staff' }).then((r) => setDocs(r.docs)).catch((e) => setMsg({ tone: 'bad', text: errorMessage(e) }));
  useEffect(() => { load(); }, []);

  const save = async (e: FormEvent) => {
    e.preventDefault(); setMsg(null);
    try {
      const body = { kind: form.kind, title: form.title, body: form.body };
      if (form.id) await api(`/knowledge/${form.id}`, { method: 'PATCH', body, as: 'staff' }); else await api('/knowledge', { body, as: 'staff' });
      setMsg({ tone: 'ok', text: 'Saved. SAM can use it straight away.' }); setForm(blank); load();
    } catch (err) { setMsg({ tone: 'bad', text: errorMessage(err) }); }
  };
  const remove = async (id: number) => {
    try { await api(`/knowledge/${id}`, { method: 'DELETE', as: 'staff' }); setDeleting(null); load(); } catch (e) { setMsg({ tone: 'bad', text: errorMessage(e) }); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <Card className="h-fit p-5">
        <h2 className="text-xl font-bold">{form.id ? 'Edit' : 'Write'} a policy or answer</h2>
        <p className="mt-1 text-fg-soft">SAM answers questions such as “what is your return policy?” from these, and names the document it used. Products, prices and stock always come from your inventory, never from here.</p>
        <form onSubmit={save} className="mt-4 space-y-4">
          <Field label="Type"><Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Doc['kind'] })}>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          <Field label="Title"><Input required minLength={2} maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Returns and exchanges" /></Field>
          <Field label="Text" hint="Write it the way you would say it to a customer."><TextArea required minLength={5} maxLength={4000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="Unworn items can be exchanged within 7 days with the bill." /></Field>
          <div className="flex gap-2"><Button type="submit">Save</Button>{form.id && <Button variant="secondary" onClick={() => setForm(blank)}>Cancel edit</Button>}</div>
        </form>
        {msg && <Notice tone={msg.tone} className="mt-4">{msg.text}</Notice>}
      </Card>
      <div className="space-y-3">
        <h2 className="flex items-center gap-2 text-xl font-bold"><BookOpen className="h-5 w-5" aria-hidden />Your documents</h2>
        {docs?.length === 0 && <Card className="p-6 text-fg-soft">None yet. SAM already knows how Samvok works and your shop details from Settings.</Card>}
        {docs?.map((d) => (
          <Card key={d.id} className="p-4">
            <div className="flex flex-wrap items-center gap-2"><Badge tone="info">{KIND_LABEL[d.kind]}</Badge><h3 className="flex-1 text-lg font-semibold">{d.title}</h3></div>
            <p className="mt-2 whitespace-pre-line text-fg-soft">{d.body}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setForm({ id: d.id, kind: d.kind, title: d.title, body: d.body })}><Pencil className="h-4 w-4" aria-hidden />Edit</Button>
              {deleting === d.id
                ? <><Button variant="danger" size="sm" onClick={() => void remove(d.id)}>Yes, delete permanently</Button><Button variant="secondary" size="sm" onClick={() => setDeleting(null)}>Keep</Button></>
                : <Button variant="ghost" size="sm" onClick={() => setDeleting(d.id)}><Trash2 className="h-4 w-4" aria-hidden />Delete…</Button>}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
