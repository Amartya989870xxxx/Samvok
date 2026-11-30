import type { ApiErrorBody, StaffIdentity } from '../../../shared/types';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

const STAFF_KEY = 'samvok.staffToken';
const STAFF_ID_KEY = 'samvok.staff';
const CUSTOMER_KEY = 'samvok.customer';
const GUEST_KEY = 'samvok.samGuest';

const staffListeners = new Set<() => void>();
export const staffAuth = {
  get: (): string | null => localStorage.getItem(STAFF_KEY),
  /** Who is signed in on this device (display only; the server checks the token on every request). */
  identity: (): StaffIdentity | null => {
    try { return localStorage.getItem(STAFF_KEY) ? JSON.parse(localStorage.getItem(STAFF_ID_KEY) ?? 'null') : null; } catch { return null; }
  },
  set: (token: string, staff: StaffIdentity) => {
    localStorage.setItem(STAFF_KEY, token);
    localStorage.setItem(STAFF_ID_KEY, JSON.stringify(staff));
    staffListeners.forEach((l) => l());
  },
  clear: () => {
    localStorage.removeItem(STAFF_KEY);
    localStorage.removeItem(STAFF_ID_KEY);
    staffListeners.forEach((l) => l());
  },
  subscribe: (cb: () => void) => { staffListeners.add(cb); return () => { staffListeners.delete(cb); }; },
};

/** SAM visitor token for server speech on public pages (voice endpoints only). */
export const samGuest = {
  get: (): string | null => {
    try {
      const v = JSON.parse(sessionStorage.getItem(GUEST_KEY) ?? 'null') as { token: string; expiresAt: string } | null;
      return v && new Date(v.expiresAt).getTime() > Date.now() + 60_000 ? v.token : null;
    } catch { return null; }
  },
  set: (v: { token: string; expiresAt: string }) => sessionStorage.setItem(GUEST_KEY, JSON.stringify(v)),
};

export interface CustomerCredentials { sessionId: string; token: string }
export const customerAuth = {
  get: (): CustomerCredentials | null => {
    try { return JSON.parse(localStorage.getItem(CUSTOMER_KEY) ?? 'null'); } catch { return null; }
  },
  set: (c: CustomerCredentials) => localStorage.setItem(CUSTOMER_KEY, JSON.stringify(c)),
  clear: () => localStorage.removeItem(CUSTOMER_KEY),
};

/** 'sam' sends whatever this device has: staff token, customer token and/or the SAM visitor token. */
export type AuthAs = 'staff' | 'customer' | 'sam' | 'none';

export async function api<T>(path: string, options: { method?: string; body?: unknown; as?: AuthAs; raw?: Blob; headers?: Record<string, string> } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.as === 'staff') {
    const t = staffAuth.get();
    if (t) headers.authorization = `Bearer ${t}`;
  } else if (options.as === 'customer') {
    const c = customerAuth.get();
    if (c) { headers['x-session-id'] = c.sessionId; headers['x-customer-token'] = c.token; }
  } else if (options.as === 'sam') {
    const t = staffAuth.get();
    if (t) headers.authorization = `Bearer ${t}`;
    const c = customerAuth.get();
    if (c) { headers['x-session-id'] = c.sessionId; headers['x-customer-token'] = c.token; }
    const g = samGuest.get();
    if (g) headers['x-sam-guest'] = g;
  }
  let body: BodyInit | undefined;
  if (options.raw) { body = options.raw; headers['content-type'] = options.raw.type || 'application/octet-stream'; }
  else if (options.body !== undefined) { body = JSON.stringify(options.body); headers['content-type'] = 'application/json'; }

  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method: options.method ?? (body ? 'POST' : 'GET'), headers, body });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the Samvok server. Check the connection.');
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error;
    if (res.status === 401 && (options.as === 'staff' || (options.as === 'sam' && headers.authorization))) staffAuth.clear();
    throw new ApiError(res.status, err?.code ?? 'HTTP_ERROR', err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return data as T;
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong');
