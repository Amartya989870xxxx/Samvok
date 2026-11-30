import { useEffect } from 'react';
import { Mic, Square } from 'lucide-react';
import type { LanguageCode, VoiceStatus } from '../../../shared/types';
import { api, customerAuth, samGuest, staffAuth } from '../lib/api';
import { useVoiceCapture } from './useVoiceCapture';
import { cx, inputCls } from './ui';

/** Ensures a SAM visitor token so public screens can use server speech when Sarvam is configured. */
export function useSamGuest(voice: VoiceStatus | null) {
  useEffect(() => {
    if (!voice?.sarvamConfigured || staffAuth.get() || customerAuth.get() || samGuest.get()) return;
    api<{ token: string; expiresAt: string }>('/sam/session', { method: 'POST' }).then(samGuest.set).catch(() => {});
  }, [voice?.sarvamConfigured]);
}

/** A text input the user can also fill by speaking (dictation). Never used for PINs. */
export function VoiceField({ value, onChange, voice, language = 'en-IN', id, placeholder, maxLength, required, autoComplete }: {
  value: string; onChange: (v: string) => void; voice: VoiceStatus | null; language?: LanguageCode; id: string; placeholder?: string; maxLength?: number; required?: boolean; autoComplete?: string;
}) {
  const capture = useVoiceCapture({ language, voice, as: 'sam', onText: (t) => onChange(t.replace(/[.。]$/, '')) });
  const listening = capture.state === 'listening';
  return (
    <div>
      <div className="flex gap-2">
        <input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={maxLength} required={required} autoComplete={autoComplete} className={cx(inputCls, 'flex-1')} />
        <button
          type="button"
          onClick={() => (listening ? capture.stop() : capture.start())}
          disabled={!capture.availability.ok || capture.state === 'processing'}
          aria-pressed={listening}
          aria-label={listening ? 'Stop dictation' : 'Fill this field by speaking'}
          title={capture.availability.ok ? 'Speak to fill this field' : capture.availability.reason}
          className={cx('inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border-2 font-semibold disabled:opacity-40', listening ? 'border-danger bg-danger-soft text-danger-ink' : 'border-sam text-sam-ink hover:bg-sam-soft')}
        >
          {listening ? <Square className="h-5 w-5" aria-hidden /> : <Mic className="h-5 w-5" aria-hidden />}
        </button>
      </div>
      {listening && <p role="status" className="mt-1 text-sm font-semibold text-sam-ink">Listening… {capture.secondsLeft}s{capture.interim ? ` · “${capture.interim}”` : ''}</p>}
      {capture.error && <p className="mt-1 text-sm text-attention-ink">{capture.error}</p>}
    </div>
  );
}
