import { useRef } from 'react';
import { Mic, MicOff, Square } from 'lucide-react';
import type { CaptureState } from './useVoiceCapture';
import { cx, Spinner } from './ui';

const HOLD_MS = 450;

/**
 * Push-to-talk. Press and hold to talk (release to send), or tap once to start
 * and tap again to stop. Keyboard: Space/Enter toggles.
 */
export function MicButton({ state, disabled, onStart, onStop, size = 'lg', label, secondsLeft, tone = 'ink' }: {
  state: CaptureState;
  disabled?: boolean;
  onStart: () => void;
  onStop: () => void;
  size?: 'lg' | 'md';
  label: string;
  secondsLeft?: number;
  tone?: 'ink' | 'marigold';
}) {
  const listening = state === 'listening';
  const processing = state === 'processing';
  const press = useRef<{ at: number; startedHere: boolean } | null>(null);

  const dims = size === 'lg' ? 'h-28 w-28 sm:h-36 sm:w-36' : 'h-20 w-20';
  const icon = size === 'lg' ? 'h-11 w-11 sm:h-14 sm:w-14' : 'h-8 w-8';
  const base = tone === 'ink' ? 'bg-primary text-on-primary' : 'bg-sam text-on-sam';

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="relative">
        {listening && (
          <>
            <span aria-hidden className={cx('absolute inset-0 rounded-full bg-madder/40 animate-pulse-ring', dims)} />
            <span aria-hidden className={cx('absolute inset-0 rounded-full bg-madder/30 animate-pulse-ring [animation-delay:0.5s]', dims)} />
          </>
        )}
        <button
          type="button"
          disabled={disabled || processing}
          aria-pressed={listening}
          aria-label={listening ? 'Stop listening' : label}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const startedHere = state === 'idle';
            press.current = { at: Date.now(), startedHere };
            if (startedHere) onStart();
          }}
          onPointerUp={() => {
            const p = press.current;
            press.current = null;
            if (!p) return;
            if (!p.startedHere) onStop(); // second tap stops
            else if (Date.now() - p.at > HOLD_MS) onStop(); // hold-to-talk released
          }}
          onPointerCancel={() => { press.current = null; }}
          onKeyDown={(e) => {
            if (e.key !== ' ' && e.key !== 'Enter') return;
            e.preventDefault();
            if (listening) onStop(); else if (state === 'idle') onStart();
          }}
          onContextMenu={(e) => e.preventDefault()}
          className={cx(
            'relative z-10 flex select-none touch-none items-center justify-center rounded-full shadow-lg transition-transform active:scale-95 disabled:opacity-40',
            dims,
            listening ? 'bg-danger text-on-danger' : base,
          )}
        >
          {processing ? (
            <Spinner className={size === 'lg' ? 'h-10 w-10 border-4' : 'h-6 w-6'} />
          ) : disabled ? (
            <MicOff className={icon} aria-hidden />
          ) : listening ? (
            <Square className={icon} fill="currentColor" aria-hidden />
          ) : (
            <Mic className={icon} aria-hidden />
          )}
        </button>
      </div>
      <p className="min-h-5 text-center text-sm font-medium text-ink-soft" aria-live="polite">
        {listening ? `Listening… ${secondsLeft ?? ''}s left · tap to send` : processing ? 'Processing…' : label}
      </p>
    </div>
  );
}
