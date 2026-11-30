import { randomToken, sha256 } from '../lib/crypto';

/**
 * Short-lived tokens that let SAM use server speech (Sarvam) on public pages
 * without a login. They grant voice transcription/synthesis only — never
 * business data or actions — and are rate-limited separately. In memory: a
 * restart simply issues new ones.
 */
const TTL_MS = 30 * 60_000;
const MAX_TOKENS = 5000;
const guests = new Map<string, number>();

export function issueSamGuestToken(): { token: string; expiresAt: string } {
  const now = Date.now();
  if (guests.size >= MAX_TOKENS) for (const [k, exp] of guests) if (exp < now) guests.delete(k);
  if (guests.size >= MAX_TOKENS) guests.delete(guests.keys().next().value!);
  const token = randomToken(24);
  guests.set(sha256(token), now + TTL_MS);
  return { token, expiresAt: new Date(now + TTL_MS).toISOString() };
}

export function verifySamGuestToken(token: string): boolean {
  const exp = guests.get(sha256(token));
  return !!exp && exp > Date.now();
}
