import { AudioLines, CircleAlert, CircleDashed, MicOff } from 'lucide-react';
import type { VoiceStatus } from '../../../shared/types';
import { cx } from './ui';

/** Always-visible, honest statement of the voice service's real health (from actual calls). */
export function VoiceModeBanner({ voice, className, compact }: { voice: VoiceStatus | null; className?: string; compact?: boolean }) {
  if (!voice) return null;
  const lastError = Object.values(voice.sarvamLastCalls).find((c) => c && !c.ok)?.error;
  const view = {
    not_configured: { Icon: MicOff, tone: 'bg-attention-soft text-attention-ink', short: 'Voice unavailable', long: 'Voice service unavailable · you can type', title: voice.speechToText.message },
    unverified: { Icon: CircleDashed, tone: 'bg-surface-2 text-fg-soft', short: 'Sarvam', long: 'Sarvam voice configured · not yet checked', title: 'Configured, but no request has been made since the server started.' },
    healthy: { Icon: AudioLines, tone: 'bg-primary-soft text-primary-ink', short: 'Sarvam voice', long: 'Sarvam voice connected', title: 'The most recent Sarvam requests succeeded.' },
    degraded: { Icon: CircleAlert, tone: 'bg-attention-soft text-attention-ink', short: 'Voice partly down', long: 'Sarvam voice partly unavailable', title: lastError ?? '' },
    unavailable: { Icon: CircleAlert, tone: 'bg-danger-soft text-danger-ink', short: 'Voice down', long: 'Sarvam voice unavailable · you can type', title: lastError ?? '' },
  }[voice.health];
  return (
    <div role="status" className={cx('inline-flex items-center gap-2 rounded-md px-2.5 py-1 text-xs font-semibold', view.tone, className)} title={view.title}>
      <view.Icon className="h-3.5 w-3.5" aria-hidden /> {compact ? view.short : view.long}
    </div>
  );
}
