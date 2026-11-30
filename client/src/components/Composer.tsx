import { useState, type FormEvent } from 'react';
import { SendHorizontal } from 'lucide-react';
import { cx } from './ui';

/** Always-available typed fallback for when speech recognition is unsupported or misheard. */
export function Composer({ onSend, placeholder, disabled, lang, className }: { onSend: (text: string) => Promise<void> | void; placeholder: string; disabled?: boolean; lang?: string; className?: string }) {
  const [text, setText] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText('');
    await onSend(t);
  };
  return (
    <form onSubmit={submit} className={cx('flex gap-2', className)}>
      <label className="sr-only" htmlFor="composer">Type a message</label>
      <input
        id="composer"
        lang={lang}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        maxLength={500}
        className="min-w-0 flex-1 rounded-xl border border-line bg-paper px-4 py-3 outline-none focus:border-primary disabled:opacity-60"
      />
      <button type="submit" disabled={disabled || !text.trim()} className="flex items-center justify-center rounded-xl bg-primary px-4 text-on-primary disabled:opacity-40" aria-label="Send">
        <SendHorizontal className="h-5 w-5" aria-hidden />
      </button>
    </form>
  );
}
