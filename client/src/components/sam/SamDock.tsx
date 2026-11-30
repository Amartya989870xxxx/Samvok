import { useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { VoiceStatus } from '../../../../shared/types';
import { useRoute } from '../../lib/router';
import { Button } from '../ui';
import { SamContext } from './SamContext';
import { SamPanel } from './SamPanel';
import { TalkToSamButton } from './TalkToSamButton';

const WELCOMED_KEY = 'samvok.sam.welcomed';
/** The counter screen shows "Talk to SAM" in its header instead of a floating button. */
const HEADER_LAUNCHER = ['/shop'];
/** Customer mode is for shoppers only: no business assistant and no administrative navigation. */
const NO_SAM = ['/customer', '/customer/order'];

/** Makes SAM available on every screen: floating launcher, first-visit welcome and the panel. */
export function SamProvider({ voice, setupRequired, children }: { voice: VoiceStatus | null; setupRequired: boolean; children: ReactNode }) {
  const { path } = useRoute();
  const [open, setOpen] = useState(false);
  const [tour, setTour] = useState(false);
  const [welcomed, setWelcomed] = useState(() => localStorage.getItem(WELCOMED_KEY) === '1');
  const markWelcomed = () => { localStorage.setItem(WELCOMED_KEY, '1'); setWelcomed(true); };
  const controls = {
    isOpen: open,
    open: (opts?: { tour?: boolean }) => { setTour(!!opts?.tour); setOpen(true); markWelcomed(); },
    close: () => { setOpen(false); setTour(false); },
  };
  const floating = !HEADER_LAUNCHER.includes(path) && !NO_SAM.includes(path);

  return (
    <SamContext.Provider value={controls}>
      {children}
      {floating && !open && (
        <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-3 sm:bottom-6 sm:right-6">
          {!welcomed && (
            <div role="dialog" aria-labelledby="sam-welcome-title" className="w-[min(22rem,calc(100vw-2rem))] rounded-xl border-2 border-sam bg-surface p-4 shadow-xl animate-rise">
              <div className="flex items-start gap-2">
                <p id="sam-welcome-title" className="flex-1 text-base font-semibold">Hello, I am SAM. Would you like a one-minute tour of Samvok?</p>
                <button type="button" onClick={markWelcomed} aria-label="Dismiss" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg hover:bg-surface-2"><X className="h-5 w-5" aria-hidden /></button>
              </div>
              <div className="mt-3 flex gap-2">
                <Button variant="sam" onClick={() => controls.open({ tour: true })}>Start the tour</Button>
                <Button variant="secondary" onClick={markWelcomed}>Not now</Button>
              </div>
            </div>
          )}
          <TalkToSamButton className="min-h-14 px-6 text-lg shadow-lg" />
        </div>
      )}
      {open && !NO_SAM.includes(path) && <SamPanel key={tour ? 'tour' : 'chat'} voice={voice} setupRequired={setupRequired} startTour={tour} onClose={controls.close} />}
    </SamContext.Provider>
  );
}
