import { Fragment, useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ChevronLeft, ChevronRight, ExternalLink, Square, Volume2, VolumeX, X } from 'lucide-react';
import type { LanguageCode, SamProposalResult, SamTurnResponse, VoiceStatus } from '../../../../shared/types';
import { getLanguage } from '../../../../shared/languages';
import { api, customerAuth, errorMessage, samGuest, staffAuth } from '../../lib/api';
import { navigate, useRoute } from '../../lib/router';
import { speak, stopSpeaking, type SpeakOutcome } from '../../voice';
import { Composer } from '../Composer';
import { LanguageSelect } from '../LanguageSelect';
import { MicButton } from '../MicButton';
import { useVoiceCapture } from '../useVoiceCapture';
import { Badge, Button, cx, Notice, Spinner } from '../ui';
import { tourSteps } from './tour';

interface Entry {
  id: number;
  who: 'you' | 'sam';
  text: string;
  turn?: SamTurnResponse;
  spoken?: SpeakOutcome | null;
  proposalResult?: SamProposalResult | null;
}

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

const SUGGESTIONS = [
  'Take me to inventory',
  'How many shirts are available?',
  "Show today's orders",
  'Which products are running low?',
  'Explain how to approve a discount',
  'Help me add a product',
];

const MUTE_KEY = 'samvok.sam.muted';
const LANG_KEY = 'samvok.sam.language';

function spokenLabel(s: SpeakOutcome | null | undefined): string | null {
  if (!s) return null;
  if (s.ok) return s.provider === 'sarvam' ? 'Spoken with Sarvam Bulbul' : 'Spoken with this device’s browser voice';
  return `Not spoken: ${s.reason ?? 'no voice available'}`;
}

function reasoningLabel(r: SamTurnResponse['reasoning']): string {
  if (r.provider === 'gemini') return `Understood with Gemini (${r.model})`;
  if (r.provider === 'groq') return `Understood with Groq (${r.model})`;
  return r.fallbackReason && !/No reasoning provider configured/.test(r.fallbackReason)
    ? `Understood with Samvok rules (${r.fallbackReason})`
    : 'Understood with Samvok rules';
}

export function SamPanel({ voice, setupRequired, startTour, onClose }: { voice: VoiceStatus | null; setupRequired: boolean; startTour: boolean; onClose: () => void }) {
  const { path } = useRoute();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(() => localStorage.getItem(MUTE_KEY) === '1');
  const [language, setLanguage] = useState<LanguageCode>(() => (localStorage.getItem(LANG_KEY) as LanguageCode | null) ?? 'en-IN');
  const [tour, setTour] = useState<number | null>(startTour ? 0 : null);
  const nextId = useRef(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const steps = tourSteps(setupRequired);

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }); }, [entries.length, phase]);
  useEffect(() => { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); if (muted) stopSpeaking(); }, [muted]);
  useEffect(() => { localStorage.setItem(LANG_KEY, language); }, [language]);

  // Public visitors get a speech-only token so SAM can use Sarvam when it is configured.
  useEffect(() => {
    if (!voice?.sarvamConfigured || staffAuth.get() || customerAuth.get() || samGuest.get()) return;
    api<{ token: string; expiresAt: string }>('/sam/session', { method: 'POST' }).then(samGuest.set).catch(() => {});
  }, [voice?.sarvamConfigured]);

  const say = async (text: string, lang: LanguageCode): Promise<SpeakOutcome | null> => {
    if (muted) return null;
    setPhase('speaking');
    const r = await speak(text, lang, voice, 'sam');
    setPhase((p) => (p === 'speaking' ? 'idle' : p));
    return r;
  };

  const add = (e: Omit<Entry, 'id'>) => {
    const id = nextId.current++;
    setEntries((list) => [...list, { ...e, id }]);
    return id;
  };
  const update = (id: number, patch: Partial<Entry>) => setEntries((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const send = async (text: string, meta: { inputMode: 'voice' | 'text'; confidence?: number } = { inputMode: 'text' }) => {
    setError(null);
    setTour(null);
    add({ who: 'you', text });
    setPhase('thinking');
    try {
      const turn = await api<SamTurnResponse>('/sam/turn', { body: { text, language, page: path, ...meta }, as: 'sam' });
      const id = add({ who: 'sam', text: turn.reply.text, turn });
      setPhase('idle');
      if (turn.action?.type === 'tour') setTour(0);
      if (turn.action?.type === 'navigate' && turn.action.auto) {
        navigate(turn.action.to);
        if (window.innerWidth < 1024) setTimeout(onClose, 900); // let small screens show the page
      }
      const spoken = await say(turn.reply.text, turn.reply.language);
      update(id, { spoken });
    } catch (e) {
      setPhase('idle');
      setError(errorMessage(e));
    }
  };

  const capture = useVoiceCapture({ language, voice, as: 'sam', onText: (t, m) => void send(t, m) });
  useEffect(() => { if (capture.state === 'listening') setPhase('listening'); else if (phase === 'listening') setPhase('idle'); }, [capture.state]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopAll = () => { capture.cancel(); stopSpeaking(); setPhase('idle'); };

  const decide = async (entry: Entry, decision: 'confirm' | 'cancel') => {
    const p = entry.turn!.proposal!;
    try {
      const result = await api<SamProposalResult>(`/sam/proposals/${p.id}/${decision}`, { method: 'POST', as: 'staff' });
      update(entry.id, { proposalResult: result });
      await say(result.message, 'en-IN');
    } catch (e) {
      update(entry.id, { proposalResult: { status: 'failed', message: errorMessage(e) } });
    }
  };

  const tourStep = tour !== null ? steps[tour] : null;
  useEffect(() => { if (tourStep) void say(tourStep.text, 'en-IN'); }, [tour]); // eslint-disable-line react-hooks/exhaustive-deps

  const phaseText: Record<Phase, string> = {
    idle: 'Ready', listening: `Listening… ${capture.secondsLeft}s`, thinking: 'Thinking…', speaking: 'Speaking…',
  };

  return (
    <div
      id="sam-panel"
      role="dialog"
      aria-modal="false"
      aria-labelledby="sam-title"
      onKeyDown={(e) => { if (e.key === 'Escape') { stopAll(); onClose(); } }}
      className="fixed inset-0 z-50 flex flex-col border-line bg-canvas shadow-2xl animate-rise lg:inset-y-0 lg:left-auto lg:right-0 lg:w-[440px] lg:border-l"
    >
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-sam text-lg font-black text-on-sam" aria-hidden>S</span>
        <div className="min-w-0 flex-1">
          <h2 id="sam-title" ref={heading} tabIndex={-1} className="text-lg font-bold leading-tight outline-none">SAM</h2>
          <p className="text-sm text-muted">Samvok Assistant Manager</p>
        </div>
        <button type="button" onClick={() => setMuted((m) => !m)} aria-pressed={muted} aria-label={muted ? 'Turn SAM’s voice on' : 'Mute SAM'} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-line hover:border-primary/60">
          {muted ? <VolumeX className="h-5 w-5" aria-hidden /> : <Volume2 className="h-5 w-5" aria-hidden />}
        </button>
        <button type="button" onClick={() => { stopAll(); onClose(); }} aria-label="Close SAM" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-line hover:border-primary/60">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-sm">
        <span role="status" aria-live="polite" className={cx('inline-flex items-center gap-2 rounded-md px-2.5 py-1 font-semibold', phase === 'idle' ? 'bg-surface text-fg-soft' : 'bg-sam-soft text-sam-ink')}>
          {phase === 'listening' && <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" aria-hidden />}
          {(phase === 'thinking' || phase === 'speaking') && <Spinner className="h-3.5 w-3.5" />}
          {phaseText[phase]}
        </span>
        <span className="flex-1" />
        <LanguageSelect id="sam-lang" label="Language you speak to SAM in" value={language} onChange={setLanguage} />
      </div>

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {tourStep && (
          <section aria-label="Guided tour" className="rounded-xl border-2 border-sam bg-sam-soft p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-sam-ink">Tour · step {tour! + 1} of {steps.length}</p>
            <h3 className="mt-1 text-xl font-bold">{tourStep.title}</h3>
            <p className="mt-2 text-base leading-relaxed">{tourStep.text}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {tourStep.to && <Button variant="primary" onClick={() => navigate(tourStep.to!)}>{tourStep.cta}<ExternalLink className="h-4 w-4" aria-hidden /></Button>}
              <span className="flex-1" />
              <Button variant="secondary" disabled={tour === 0} onClick={() => setTour((t) => Math.max(0, t! - 1))} aria-label="Previous step"><ChevronLeft className="h-5 w-5" aria-hidden />Back</Button>
              {tour! < steps.length - 1
                ? <Button variant="sam" onClick={() => setTour((t) => t! + 1)}>Next<ChevronRight className="h-5 w-5" aria-hidden /></Button>
                : <Button variant="sam" onClick={() => { setTour(null); stopSpeaking(); }}>Finish</Button>}
            </div>
            <button type="button" className="mt-3 text-sm font-semibold underline" onClick={() => { setTour(null); stopSpeaking(); }}>End tour</button>
          </section>
        )}

        {entries.length === 0 && !tourStep && (
          <section className="space-y-3">
            <p className="text-lg font-semibold">Hello, I am SAM. What would you like to do?</p>
            <p className="text-fg-soft">Press the orange microphone and speak, or type below. I can open screens, explain how things work, check stock and orders, and prepare inventory changes. I always ask before changing anything.</p>
            <ul className="flex flex-wrap gap-2" aria-label="Things you can ask">
              {SUGGESTIONS.map((s) => (
                <li key={s}><button type="button" onClick={() => void send(s)} className="min-h-11 rounded-lg border border-line bg-surface px-3 text-left text-sm font-medium hover:border-primary/60">{s}</button></li>
              ))}
            </ul>
            <Button variant="secondary" onClick={() => setTour(0)}>Take the guided tour</Button>
          </section>
        )}

        {entries.map((e) => e.who === 'you' ? (
          <div key={e.id} className="ml-10 rounded-xl bg-primary px-4 py-2.5 text-on-primary">
            <p className="sr-only">You said:</p>
            <p>{e.text}</p>
          </div>
        ) : (
          <article key={e.id} className="mr-6 space-y-2 rounded-xl border border-line bg-surface px-4 py-3">
            <p className="sr-only">SAM replied:</p>
            {e.turn!.corrections.length > 0 && (
              <p className="text-sm text-muted">Heard “{e.turn!.heard}”, understood {e.turn!.corrections.map((c) => `“${c.to}”`).join(', ')}.</p>
            )}
            <p className="text-base leading-relaxed" lang={getLanguage(e.turn!.reply.language).browserTag}>{e.text}</p>
            {e.turn!.reply.note && <p className="text-sm text-attention-ink">{e.turn!.reply.note}</p>}

            {e.turn!.proposal && (
              <div className="rounded-lg border-2 border-attention bg-attention-soft p-3 text-attention-ink">
                <p className="font-bold">Please confirm this change</p>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                  {e.turn!.proposal.details.map(([k, v]) => (<Fragment key={k}><dt className="font-semibold">{k}</dt><dd>{v}</dd></Fragment>))}
                </dl>
                {e.proposalResult ? (
                  <Notice tone={e.proposalResult.status === 'confirmed' ? 'ok' : e.proposalResult.status === 'cancelled' ? 'info' : 'bad'} className="mt-3">{e.proposalResult.message}</Notice>
                ) : (
                  <div className="mt-3 flex gap-2">
                    <Button variant="primary" onClick={() => void decide(e, 'confirm')}><Check className="h-5 w-5" aria-hidden />Confirm</Button>
                    <Button variant="secondary" onClick={() => void decide(e, 'cancel')}>Cancel</Button>
                  </div>
                )}
              </div>
            )}

            {e.turn!.action?.type === 'navigate' && !e.turn!.action.auto && (
              <Button variant="secondary" size="sm" onClick={() => navigate((e.turn!.action as { to: string }).to)}>
                Open {(e.turn!.action as { label: string }).label}<ExternalLink className="h-4 w-4" aria-hidden />
              </Button>
            )}

            {e.turn!.sources.length > 0 && (
              <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
                <BookOpen className="h-4 w-4" aria-hidden />From:
                {e.turn!.sources.map((s) => <Badge key={s.id} tone="neutral">{s.title}{s.source === 'guide' ? ' · Samvok guide' : s.source === 'business' ? ' · shop details' : ` · shop ${s.source}`}</Badge>)}
              </p>
            )}
            <p className="text-xs text-muted">{reasoningLabel(e.turn!.reasoning)}{spokenLabel(e.spoken) ? ` · ${spokenLabel(e.spoken)}` : ''}</p>
          </article>
        ))}
        {phase === 'thinking' && <p className="flex items-center gap-2 text-muted"><Spinner />SAM is thinking…</p>}
      </div>

      <footer className="space-y-3 border-t border-line bg-surface px-4 py-3">
        {error && <Notice tone="bad">{error}</Notice>}
        {capture.error && <Notice tone="warn">{capture.error}</Notice>}
        {!capture.availability.ok && <Notice tone="info" className="text-xs">Voice input: {capture.availability.reason} You can type instead.</Notice>}
        {capture.interim && capture.state !== 'idle' && <p className="text-sm text-fg-soft">“{capture.interim}”</p>}
        <div className="flex items-center gap-3">
          <MicButton size="md" tone="marigold" state={capture.state} disabled={!capture.availability.ok || phase === 'thinking'} onStart={() => { stopSpeaking(); capture.start(); }} onStop={capture.stop} label="Talk to SAM" secondsLeft={capture.secondsLeft} />
          <div className="min-w-0 flex-1 space-y-2">
            <Composer onSend={(t) => send(t)} placeholder={`Type to SAM in ${getLanguage(language).name}…`} disabled={phase === 'thinking'} lang={getLanguage(language).browserTag} />
            {(phase === 'listening' || phase === 'speaking') && (
              <Button variant="danger" size="sm" onClick={stopAll}><Square className="h-4 w-4" aria-hidden />Stop</Button>
            )}
          </div>
        </div>
        <p className="text-xs text-muted">
          {capture.provider.label} · SAM listens only while the microphone button is active. Hands-free “Hey SAM” is planned and not available yet.
        </p>
      </footer>
    </div>
  );
}
