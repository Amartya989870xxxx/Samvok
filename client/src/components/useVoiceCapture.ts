import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LanguageCode, VoiceStatus } from '../../../shared/types';
import type { AuthAs } from '../lib/api';
import { chooseInput, stopSpeaking, type SpeechCapture } from '../voice';

export type CaptureState = 'idle' | 'listening' | 'processing';

/** Push-to-talk lifecycle around whichever speech input provider is available. */
export function useVoiceCapture(opts: {
  language: LanguageCode;
  voice: VoiceStatus | null;
  as: AuthAs;
  /** Recognised speech; sent through the same conversation turn as typed text, tagged as voice. */
  onText: (text: string, meta: { inputMode: 'voice'; confidence?: number }) => void;
}) {
  const provider = useMemo(() => chooseInput(opts.voice, opts.as), [opts.voice, opts.as]);
  const availability = provider.availability(opts.language);
  const maxSeconds = opts.voice?.maxRecordingSeconds ?? 15;
  const [state, setState] = useState<CaptureState>('idle');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(maxSeconds);
  const capture = useRef<SpeechCapture | null>(null);
  const onText = useRef(opts.onText);
  onText.current = opts.onText;
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearTick = () => { if (tick.current) clearInterval(tick.current); tick.current = null; };

  const start = useCallback(() => {
    if (!availability.ok || capture.current) return;
    stopSpeaking();
    setError(null);
    setInterim('');
    setState('listening');
    setSecondsLeft(maxSeconds);
    const startedAt = Date.now();
    tick.current = setInterval(() => setSecondsLeft(Math.max(0, maxSeconds - Math.floor((Date.now() - startedAt) / 1000))), 250);
    capture.current = provider.start(opts.language, {
      onInterim: (t) => setInterim(t),
      onFinal: ({ text, confidence }) => { setInterim(text); onText.current(text, { inputMode: 'voice', confidence }); },
      onError: (m) => setError(m),
      onEnd: () => { clearTick(); capture.current = null; setState('idle'); },
    }, maxSeconds);
  }, [availability.ok, provider, opts.language, maxSeconds]);

  const stop = useCallback(() => {
    if (!capture.current) return;
    clearTick();
    setState('processing');
    capture.current.stop();
  }, []);

  const cancel = useCallback(() => { capture.current?.cancel(); clearTick(); }, []);
  useEffect(() => () => { capture.current?.cancel(); clearTick(); }, []);

  return { provider, availability, state, interim, error, secondsLeft, maxSeconds, start, stop, cancel, clearError: () => setError(null) };
}
