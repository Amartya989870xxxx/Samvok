import type { AppConfig } from '../config';
import type { ProviderHealth } from '../../../shared/types';
import { GeminiProvider, GroqProvider, ReasoningError, type ProviderName, type ReasoningProvider, type StructuredRequest } from './providers';

export interface ReasoningAttempt { provider: ProviderName; model: string | null; ok: boolean; error?: string; retryable?: boolean }

export interface ReasoningOutcome<T> {
  value: T | null;
  /** Which provider produced `value`; null means the caller must use deterministic logic. */
  provider: ProviderName | null;
  model: string | null;
  attempts: ReasoningAttempt[];
  /** Why no model result was used (shown to staff, never hidden). */
  fallbackReason: string | null;
}

export interface ProviderStatus {
  configured: boolean;
  model: string | null;
  lastCall: { ok: boolean; at: string; error?: string } | null;
  health: ProviderHealth;
  cooldownUntil: string | null;
}

/** After a retryable failure (overload, rate limit), skip that provider briefly instead of waiting on it every turn. */
export const COOLDOWN_MS = 60_000;

export interface ReasoningStatus {
  gemini: ProviderStatus;
  groq: ProviderStatus;
  /** True when at least one provider has a key and model. */
  available: boolean;
}

/**
 * Gemini → Groq → deterministic. Groq is tried only after a *retryable* Gemini
 * failure (rate limit, temporary 5xx, timeout, network). A malformed request,
 * rejected key, billing problem or invalid output is not retried elsewhere: the
 * caller falls back to deterministic logic and the reason is reported.
 */
export class ReasoningService {
  private readonly last = new Map<ProviderName, ProviderStatus['lastCall']>();
  private readonly cooldown = new Map<ProviderName, number>();
  readonly gemini: ReasoningProvider;
  readonly groq: ReasoningProvider;

  constructor(config: AppConfig['reasoning'], providers?: { gemini?: ReasoningProvider; groq?: ReasoningProvider }) {
    this.gemini = providers?.gemini ?? new GeminiProvider({ ...config.gemini, timeoutMs: config.timeoutMs });
    this.groq = providers?.groq ?? new GroqProvider({ ...config.groq, timeoutMs: config.timeoutMs });
  }

  status(): ReasoningStatus {
    const one = (p: ReasoningProvider): ProviderStatus => {
      const lastCall = this.last.get(p.name) ?? null;
      const until = this.cooldown.get(p.name);
      return {
        configured: p.isConfigured(),
        model: p.model,
        lastCall,
        health: !p.isConfigured() ? 'not_configured' : !lastCall ? 'unverified' : lastCall.ok ? 'healthy' : 'unavailable',
        cooldownUntil: until && until > Date.now() ? new Date(until).toISOString() : null,
      };
    };
    return { gemini: one(this.gemini), groq: one(this.groq), available: this.gemini.isConfigured() || this.groq.isConfigured() };
  }

  async generate<T>(req: StructuredRequest, validate: (raw: unknown) => T | null): Promise<ReasoningOutcome<T>> {
    const attempts: ReasoningAttempt[] = [];
    const chain = [this.gemini, this.groq].filter((p) => p.isConfigured());
    if (chain.length === 0) return { value: null, provider: null, model: null, attempts, fallbackReason: 'No reasoning provider configured' };

    for (const provider of chain) {
      const until = this.cooldown.get(provider.name);
      if (until && until > Date.now() && provider !== chain.at(-1)) {
        attempts.push({ provider: provider.name, model: provider.model, ok: false, error: 'skipped: recently unavailable, cooling down', retryable: true });
        continue;
      }
      try {
        const raw = await provider.generate(req);
        const value = validate(raw);
        if (value === null) throw new ReasoningError(provider.name, 'output failed validation', false);
        this.last.set(provider.name, { ok: true, at: new Date().toISOString() });
        this.cooldown.delete(provider.name);
        attempts.push({ provider: provider.name, model: provider.model, ok: true });
        return { value, provider: provider.name, model: provider.model, attempts, fallbackReason: null };
      } catch (err) {
        const e = err instanceof ReasoningError ? err : new ReasoningError(provider.name, err instanceof Error ? err.message : 'failed', false);
        this.last.set(provider.name, { ok: false, at: new Date().toISOString(), error: e.message });
        attempts.push({ provider: provider.name, model: provider.model, ok: false, error: e.message, retryable: e.retryable });
        if (e.retryable) this.cooldown.set(provider.name, Date.now() + COOLDOWN_MS);
        if (!e.retryable) break; // never silently retry a request the service rejected
      }
    }
    const lastAttempt = attempts.at(-1)!;
    return { value: null, provider: null, model: null, attempts, fallbackReason: `${lastAttempt.provider} ${lastAttempt.error}` };
  }

  /** One small real request per configured provider (independently, no fallback), to report genuine health. */
  async verify(req: StructuredRequest, validate: (raw: unknown) => unknown): Promise<ReasoningStatus> {
    for (const p of [this.gemini, this.groq].filter((x) => x.isConfigured())) {
      try {
        const raw = await p.generate(req);
        if (validate(raw) === null) throw new ReasoningError(p.name, 'output failed validation', false);
        this.last.set(p.name, { ok: true, at: new Date().toISOString() });
        this.cooldown.delete(p.name);
      } catch (err) {
        const e = err instanceof ReasoningError ? err : new ReasoningError(p.name, err instanceof Error ? err.message : 'failed', false);
        this.last.set(p.name, { ok: false, at: new Date().toISOString(), error: e.message });
        if (e.retryable) this.cooldown.set(p.name, Date.now() + COOLDOWN_MS);
      }
    }
    return this.status();
  }
}
