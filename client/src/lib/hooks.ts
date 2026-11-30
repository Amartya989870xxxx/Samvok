import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReasoningStatus, SetupStatus, StaffIdentity, StoreSettings, VoiceStatus } from '../../../shared/types';
import type { Language } from '../../../shared/languages';
import { api, staffAuth } from './api';

/** Calls `fn` immediately and then every `ms` while the tab is visible. */
export function usePolling(fn: () => Promise<void> | void, ms: number, deps: unknown[] = []) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stopped) return;
      if (document.visibilityState === 'visible') {
        try { await saved.current(); } catch { /* surfaced by caller */ }
      }
      if (!stopped) timer = setTimeout(tick, ms);
    };
    tick();
    return () => { stopped = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);
}

export interface StoreInfo { store: StoreSettings | null; languages: readonly Language[]; demoAuth: boolean; setup: SetupStatus }

export function useStoreInfo() {
  const [info, setInfo] = useState<StoreInfo | null>(null);
  const [voice, setVoice] = useState<VoiceStatus | null>(null);
  const [reasoning, setReasoning] = useState<ReasoningStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = async () => {
    try {
      const [s, h] = await Promise.all([api<StoreInfo>('/store'), api<{ voice: VoiceStatus; reasoning: ReasoningStatus }>('/health')]);
      setInfo(s); setVoice(h.voice); setReasoning(h.reasoning); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed to load'); }
  };
  useEffect(() => { reload(); }, []);
  return { info, voice, reasoning, error, reload };
}

/** The signed-in staff member on this device, kept in sync across components. */
export function useStaff(): StaffIdentity | null {
  const json = useSyncExternalStore(staffAuth.subscribe, () => JSON.stringify(staffAuth.identity()));
  return JSON.parse(json) as StaffIdentity | null;
}
