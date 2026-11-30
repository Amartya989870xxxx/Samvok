import { AudioLines } from 'lucide-react';
import { cx } from '../ui';
import { useSam } from './SamContext';

/** The one entry point to SAM, used in headers and as the floating launcher. */
export function TalkToSamButton({ className, compact = false }: { className?: string; compact?: boolean }) {
  const sam = useSam();
  return (
    <button
      type="button"
      onClick={() => (sam.isOpen ? sam.close() : sam.open())}
      aria-expanded={sam.isOpen}
      aria-controls="sam-panel"
      className={cx('inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-sam px-4 font-bold text-on-sam hover:bg-sam-strong', className)}
    >
      <AudioLines className="h-5 w-5" aria-hidden />
      {compact ? <span>SAM</span> : <span>Talk to SAM</span>}
    </button>
  );
}
