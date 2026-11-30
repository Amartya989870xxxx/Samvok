import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Keyboard, LogOut, ShoppingBag, Volume2, VolumeX } from 'lucide-react';
import type { ConversationSnapshot, LanguageCode, VoiceStatus } from '../../../shared/types';
import { getLanguage, LANGUAGES } from '../../../shared/languages';
import { formatPaise } from '../../../shared/money';
import { Composer } from '../components/Composer';
import { MessageList } from '../components/Conversation';
import { LanguageSelect } from '../components/LanguageSelect';
import { Logo } from '../components/Logo';
import { MicButton } from '../components/MicButton';
import { Badge, Button, Notice, Spinner } from '../components/ui';
import { useVoiceCapture } from '../components/useVoiceCapture';
import { VoiceModeBanner } from '../components/VoiceModeBanner';
import { ThemeToggle } from '../components/ThemeToggle';
import { api, errorMessage } from '../lib/api';
import type { StoreInfo } from '../lib/hooks';
import { t } from '../lib/i18n';
import { Link, navigate, useTitle } from '../lib/router';
import { useCustomerSession } from '../lib/useCustomerSession';
import { speak, stopSpeaking } from '../voice';

function Welcome({ info, voice, onStart }: { info: StoreInfo | null; voice: VoiceStatus | null; onStart: (l: LanguageCode) => Promise<void> }) {
  const [busy, setBusy] = useState<LanguageCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const featured = info?.store?.defaultCustomerLanguage ?? 'ta-IN';
  const ordered = [...LANGUAGES].sort((a, b) => (a.code === featured ? -1 : b.code === featured ? 1 : 0));
  return (
    <div className="mx-auto flex min-h-full max-w-4xl flex-col px-5 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3"><Logo link={false} /><div className="flex items-center gap-2"><VoiceModeBanner voice={voice} /><ThemeToggle /></div></header>
      <div className="flex flex-1 flex-col justify-center py-10">
        <p className="text-center text-sm font-semibold uppercase tracking-[0.2em] text-madder">{info?.store?.name}</p>
        <h1 className="mt-3 text-center font-display text-4xl font-semibold sm:text-5xl">
          {getLanguage(featured).code === 'en-IN' ? 'Welcome' : `${t('welcome', featured)} · Welcome`}
        </h1>
        <p className="mt-3 text-center text-lg text-ink-soft">{t('chooseLanguage', featured)} · Choose your language</p>
        {error && <Notice tone="bad" className="mx-auto mt-6 max-w-md">{error}</Notice>}
        <ul className="mx-auto mt-10 grid w-full max-w-3xl grid-cols-2 gap-3 sm:grid-cols-3">
          {ordered.map((l) => (
            <li key={l.code}>
              <button
                type="button"
                disabled={!!busy}
                onClick={async () => { setBusy(l.code); setError(null); try { await onStart(l.code); } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); } }}
                className={`flex w-full flex-col items-start rounded-2xl border px-5 py-4 text-left transition hover:-translate-y-0.5 hover:shadow-md disabled:opacity-60 ${l.code === featured ? 'border-ink bg-primary text-on-primary' : 'border-line bg-paper'}`}
              >
                <span lang={l.browserTag} className="text-2xl font-semibold">{l.nativeName}</span>
                <span className={`text-sm ${l.code === featured ? 'text-on-primary/75' : 'text-muted'}`}>{l.name}</span>
                {busy === l.code && <Spinner className="mt-2" />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function CustomerPage({ info, voice }: { info: StoreInfo | null; voice: VoiceStatus | null }) {
  const session = useCustomerSession();
  const { snapshot } = session;
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [speakNote, setSpeakNote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [showKeyboard, setShowKeyboard] = useState(false);
  const lastSpoken = useRef<number | null>(null);
  const speakGreeting = useRef(false);

  const lang: LanguageCode = snapshot?.session.customerLanguage ?? 'en-IN';
  useTitle('Customer mode');

  const say = async (text: string, language: LanguageCode) => {
    const r = await speak(text, language, voice, 'customer');
    setSpeakNote(r.ok ? null : `Spoken audio unavailable: ${(r.reason ?? 'no voice').replace(/\.$/, '')}. Showing text only.`);
  };

  // Speak new replies addressed to the customer (Samvok and translated shopkeeper messages).
  useEffect(() => {
    if (!snapshot) return;
    const msgs = snapshot.messages;
    const maxId = msgs.at(-1)?.id ?? 0;
    if (lastSpoken.current === null) {
      lastSpoken.current = speakGreeting.current ? 0 : maxId;
      speakGreeting.current = false;
    }
    const fresh = msgs.filter((m) => m.id > lastSpoken.current! && m.speaker !== 'customer' && m.forCustomer?.text);
    lastSpoken.current = maxId;
    if (autoSpeak && fresh.length) {
      const last = fresh.at(-1)!;
      void say(last.forCustomer!.text!, last.forCustomer!.language);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.messages.at(-1)?.id]);

  const sendTurn = async (text: string, meta: { inputMode: 'voice' | 'text'; confidence?: number } = { inputMode: 'text' }) => {
    if (!snapshot) return;
    setSending(true); setSendError(null);
    try {
      const res = await api<{ snapshot: ConversationSnapshot }>('/conversation/turn', {
        body: { sessionId: snapshot.session.id, speaker: 'customer', text, language: lang, ...meta },
        as: 'customer',
      });
      session.setSnapshot(res.snapshot);
    } catch (e) { setSendError(errorMessage(e)); }
    finally { setSending(false); }
  };

  const capture = useVoiceCapture({ language: lang, voice, as: 'customer', onText: (text, meta) => void sendTurn(text, meta) });

  if (info?.setup.setupRequired) {
    return (
      <div className="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center px-5 text-center">
        <h1 className="text-3xl font-bold">This shop is getting ready</h1>
        <p className="mt-3 text-lg text-fg-soft">The owner has not finished setting up Samvok yet, so there are no products to ask about.</p>
        <Link to="/setup" className="mt-6 inline-flex min-h-14 items-center rounded-lg bg-primary px-6 text-lg font-bold text-on-primary">Owner: start setup</Link>
      </div>
    );
  }

  if (!session.creds || !snapshot) {
    if (session.creds && !snapshot) return <div className="flex h-full items-center justify-center"><Spinner className="h-8 w-8" /></div>;
    return <Welcome info={info} voice={voice} onStart={async (l) => { speakGreeting.current = true; lastSpoken.current = null; await session.start(l); }} />;
  }

  const changeLanguage = async (l: LanguageCode) => {
    stopSpeaking();
    const res = await api<{ snapshot: ConversationSnapshot }>(`/conversation/sessions/${snapshot.session.id}`, { method: 'PATCH', body: { customerLanguage: l }, as: 'customer' });
    session.setSnapshot(res.snapshot);
  };

  const quote = snapshot.quote;
  const itemCount = quote.lines.reduce((n, l) => n + l.quantity, 0);
  const pendingDiscount = snapshot.discountRequests.some((d) => d.status === 'pending');
  const ordered = snapshot.session.status === 'ordered';
  const lastIntent = snapshot.messages.at(-1)?.intent;
  const micUnavailable = !capture.availability.ok;

  return (
    <div className="flex h-full flex-col">
      <header className="z-20 shrink-0 border-b border-line bg-canvas/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-3 px-4 py-3">
          <Logo compact link={false} />
          <div className="min-w-0 flex-1">
            <p className="hidden truncate font-semibold sm:block">{info?.store?.name}</p>
            <VoiceModeBanner voice={voice} compact className="mt-0.5 hidden sm:inline-flex" />
          </div>
          <LanguageSelect id="customer-lang" label="Your language" value={lang} onChange={changeLanguage} />
          <button type="button" onClick={() => { setAutoSpeak((v) => !v); stopSpeaking(); }} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-line hover:border-primary/60" aria-label={autoSpeak ? 'Mute spoken replies' : 'Read replies aloud'} aria-pressed={autoSpeak}>
            {autoSpeak ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5 text-muted" />}
          </button>
          <button type="button" onClick={() => { stopSpeaking(); void session.end(); }} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-line hover:border-primary/60" aria-label={t('newCustomer', lang)} title={t('newCustomer', lang)}>
            <LogOut className="h-5 w-5" />
          </button>
          <ThemeToggle />
        </div>
        <div className="flex justify-center pb-2 sm:hidden"><VoiceModeBanner voice={voice} compact /></div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pb-4 pt-5">
        <MessageList messages={snapshot.messages} perspective="customer" onSpeak={(text, l) => void say(text, l)} />
        {sending && <p className="mt-4 flex items-center gap-2 text-sm text-muted"><Spinner /> SAM is answering…</p>}
        </div>
      </main>

      <footer className="z-20 shrink-0 border-t border-line bg-ivory/95 shadow-[0_-8px_24px_rgba(31,27,77,0.06)]">
        <div className="mx-auto max-w-3xl space-y-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          {session.error && <Notice tone="bad">{session.error}</Notice>}
          {sendError && <Notice tone="bad">{sendError}</Notice>}
          {capture.error && <Notice tone="warn">{capture.error}</Notice>}
          {speakNote && autoSpeak && <Notice tone="info" className="text-xs">{speakNote}</Notice>}

          {ordered && session.order ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-primary px-4 py-3 text-on-primary">
              <div>
                <p className="font-bold">{t('orderConfirmed', lang)} · {session.order.orderNumber}</p>
                <p className="text-sm text-on-primary/85">{t('payAtCounter', lang)}</p>
              </div>
              <Button variant="secondary" onClick={() => navigate('/customer/order')}>{t('review', lang)}</Button>
            </div>
          ) : itemCount > 0 && (
            <button
              type="button"
              onClick={() => navigate('/customer/order')}
              className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-left transition ${lastIntent === 'prepare_order' ? 'bg-sam text-on-sam ring-4 ring-marigold/30' : 'bg-paper border border-line'}`}
            >
              <span className="flex items-center gap-3">
                <ShoppingBag className="h-5 w-5" aria-hidden />
                <span>
                  <span className="block font-semibold">{t('yourOrder', lang)} · {itemCount} · {formatPaise(quote.totalPaise)}</span>
                  {pendingDiscount && <Badge tone="warn" className="mt-0.5">{t('discountPending', lang)}</Badge>}
                  {quote.discountBps > 0 && <Badge tone="ok" className="mt-0.5">−{quote.discountBps / 100}%</Badge>}
                </span>
              </span>
              <span className="flex items-center gap-1 text-sm font-semibold">{t('review', lang)} <ChevronRight className="h-4 w-4" aria-hidden /></span>
            </button>
          )}

          {!ordered && (
            <>
              {capture.interim && capture.state !== 'idle' && (
                <p className="rounded-xl bg-paper px-4 py-2 text-center text-lg text-ink-soft" aria-live="polite">“{capture.interim}”</p>
              )}
              <div className="flex items-center justify-center gap-6">
                <MicButton
                  state={capture.state}
                  disabled={micUnavailable || sending}
                  onStart={capture.start}
                  onStop={capture.stop}
                  label={micUnavailable ? 'Voice input unavailable' : t('tapToSpeak', lang)}
                  secondsLeft={capture.secondsLeft}
                />
              </div>
              {micUnavailable && <Notice tone="warn" className="text-center">{capture.availability.reason} Use the keyboard below.</Notice>}
              {(showKeyboard || micUnavailable) ? (
                <Composer onSend={sendTurn} placeholder={t('typeInstead', lang)} disabled={sending} lang={getLanguage(lang).browserTag} />
              ) : (
                <button type="button" onClick={() => setShowKeyboard(true)} className="mx-auto flex items-center gap-2 text-sm font-semibold text-ink-soft hover:text-ink">
                  <Keyboard className="h-4 w-4" aria-hidden /> {t('typeInstead', lang)}
                </button>
              )}
            </>
          )}
          {ordered && (
            <Button variant="secondary" className="w-full" onClick={() => void session.end()}>{t('newCustomer', lang)}</Button>
          )}
        </div>
      </footer>
    </div>
  );
}
