import { Languages } from 'lucide-react';
import type { LanguageCode } from '../../../shared/types';
import { LANGUAGES } from '../../../shared/languages';

export function LanguageSelect({ value, onChange, label, id }: { value: LanguageCode; onChange: (l: LanguageCode) => void; label: string; id: string }) {
  return (
    <label htmlFor={id} className="inline-flex items-center gap-2 rounded-xl border border-line bg-paper px-3 py-1.5 text-sm">
      <Languages className="h-4 w-4 text-muted" aria-hidden />
      <span className="sr-only">{label}</span>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as LanguageCode)} className="bg-transparent font-semibold outline-none">
        {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.nativeName} · {l.name}</option>)}
      </select>
    </label>
  );
}
