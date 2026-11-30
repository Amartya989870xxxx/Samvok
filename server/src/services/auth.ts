import crypto from 'node:crypto';
import type { Db } from '../db/connection';
import type { AppConfig } from '../config';
import type { StaffAccount, StaffIdentity, StaffRole } from '../../../shared/types';
import { AppError } from '../lib/errors';
import { randomToken, safeEqual, sha256 } from '../lib/crypto';
import { nowIso } from '../lib/time';
import { recordAudit } from './audit';
import { findStoreSettings } from './store';

/**
 * Staff authentication by PIN.
 *
 * - Each owner/shopkeeper account has its own 4–8 digit PIN, stored as a salted
 *   scrypt hash. PINs are unique among active accounts, so the PIN alone
 *   identifies the person (simple for a busy counter).
 * - Shops created before accounts existed keep working with the shared OWNER_PIN
 *   (demo default 2468) until the owner creates an owner account; from then on
 *   the shared PIN and its sessions stop working.
 * - Voice, or anything said in a conversation, never authenticates anyone.
 *
 * This is still small-shop security: no passwords, MFA or device binding.
 */

const MAX_FAILURES = 5;
const LOCKOUT_MS = 60_000;
const failures = new Map<string, { count: number; lockedUntil: number }>();

export function resetLoginThrottle(): void {
  failures.clear();
}

const PIN_RE = /^\d{4,8}$/;
/** Owners protect prices, staff and settings, so their PINs are longer. */
const OWNER_PIN_RE = /^\d{6,8}$/;

function assertPinStrength(pin: string, role: StaffRole): void {
  if (role === 'owner' && !OWNER_PIN_RE.test(pin)) throw new AppError('VALIDATION_ERROR', 'Owner PINs must be 6–8 digits');
  if (!PIN_RE.test(pin)) throw new AppError('VALIDATION_ERROR', 'PIN must be 4–8 digits');
}

export function hashPin(pin: string, salt = crypto.randomBytes(16).toString('hex')): { hash: string; salt: string } {
  return { hash: crypto.scryptSync(pin, salt, 32).toString('hex'), salt };
}

function pinMatches(pin: string, hash: string, salt: string): boolean {
  const candidate = crypto.scryptSync(pin, salt, 32);
  const stored = Buffer.from(hash, 'hex');
  return stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate);
}

interface AccountRow { id: number; name: string; role: StaffRole; pin_hash: string; pin_salt: string; active: number; created_at: string }

const activeAccounts = (db: Db) => db.prepare('SELECT * FROM staff_accounts WHERE active = 1').all() as unknown as AccountRow[];
export const countActiveOwners = (db: Db) => (db.prepare("SELECT COUNT(*) AS n FROM staff_accounts WHERE active = 1 AND role = 'owner'").get() as { n: number }).n;
const hasAnyAccount = (db: Db) => (db.prepare('SELECT COUNT(*) AS n FROM staff_accounts').get() as { n: number }).n > 0;

/** The shared PIN only works for shops that existed before accounts and have none yet. */
export function legacyPinActive(db: Db): boolean {
  return !!findStoreSettings(db) && !hasAnyAccount(db);
}

const mapAccount = (r: AccountRow): StaffAccount => ({ id: r.id, name: r.name, role: r.role, active: r.active === 1, createdAt: r.created_at });

export function listStaffAccounts(db: Db): StaffAccount[] {
  return (db.prepare('SELECT * FROM staff_accounts ORDER BY role, name').all() as unknown as AccountRow[]).map(mapAccount);
}

function assertPinFree(db: Db, pin: string, exceptId?: number): void {
  if (!PIN_RE.test(pin)) throw new AppError('VALIDATION_ERROR', 'PIN must be 4–8 digits');
  if (activeAccounts(db).some((a) => a.id !== exceptId && pinMatches(pin, a.pin_hash, a.pin_salt))) {
    throw new AppError('CONFLICT', 'That PIN is already used by another person. Choose a different PIN.');
  }
}

export function createStaffAccount(db: Db, input: { name: string; role: StaffRole; pin: string }, actor: string): StaffAccount {
  const name = input.name.trim();
  if (!name || name.length > 60) throw new AppError('VALIDATION_ERROR', 'Name must be 1–60 characters');
  assertPinStrength(input.pin, input.role);
  assertPinFree(db, input.pin);
  const firstAccount = !hasAnyAccount(db);
  const { hash, salt } = hashPin(input.pin);
  const now = nowIso();
  const r = db.prepare('INSERT INTO staff_accounts (name, role, pin_hash, pin_salt, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
    .run(name, input.role, hash, salt, now, now);
  // Once real accounts exist, sessions opened with the shared PIN end.
  if (firstAccount) db.prepare('DELETE FROM staff_sessions WHERE account_id IS NULL').run();
  recordAudit(db, { actor, action: 'staff.account_created', entityType: 'staff_account', entityId: Number(r.lastInsertRowid), details: { name, role: input.role } });
  return mapAccount(db.prepare('SELECT * FROM staff_accounts WHERE id = ?').get(r.lastInsertRowid) as unknown as AccountRow);
}

export function updateStaffAccount(db: Db, id: number, patch: { name?: string; pin?: string; active?: boolean; role?: StaffRole }, actor: string): StaffAccount {
  const row = db.prepare('SELECT * FROM staff_accounts WHERE id = ?').get(id) as unknown as AccountRow | undefined;
  if (!row) throw new AppError('NOT_FOUND', 'Staff account not found');
  const losesOwner = row.role === 'owner' && row.active === 1 && (patch.active === false || (patch.role && patch.role !== 'owner'));
  if (losesOwner && countActiveOwners(db) <= 1) throw new AppError('CONFLICT', 'The shop must keep at least one active owner');
  if (patch.pin !== undefined) { assertPinStrength(patch.pin, patch.role ?? row.role); assertPinFree(db, patch.pin, id); }
  else if (patch.role === 'owner' && row.role !== 'owner') throw new AppError('VALIDATION_ERROR', 'Set a new 6–8 digit PIN when making someone an owner');
  const name = patch.name?.trim() ?? row.name;
  if (!name || name.length > 60) throw new AppError('VALIDATION_ERROR', 'Name must be 1–60 characters');
  const { hash, salt } = patch.pin !== undefined ? hashPin(patch.pin) : { hash: row.pin_hash, salt: row.pin_salt };
  const active = patch.active ?? row.active === 1;
  db.prepare('UPDATE staff_accounts SET name = ?, role = ?, pin_hash = ?, pin_salt = ?, active = ?, updated_at = ? WHERE id = ?')
    .run(name, patch.role ?? row.role, hash, salt, active ? 1 : 0, nowIso(), id);
  // A changed PIN, role or deactivation signs the person out everywhere.
  if (patch.pin !== undefined || patch.active === false || patch.role) db.prepare('DELETE FROM staff_sessions WHERE account_id = ?').run(id);
  recordAudit(db, { actor, action: 'staff.account_updated', entityType: 'staff_account', entityId: id, details: { name: patch.name, active: patch.active, role: patch.role, pinChanged: patch.pin !== undefined } });
  return mapAccount(db.prepare('SELECT * FROM staff_accounts WHERE id = ?').get(id) as unknown as AccountRow);
}

/** Opens a staff session for a known identity (used after setup and by login). */
export function openSession(db: Db, config: AppConfig, identity: StaffIdentity): { token: string; expiresAt: string } {
  const token = randomToken();
  const hours = identity.role === 'owner' ? Math.min(config.ownerSessionHours, config.staffSessionHours) : config.staffSessionHours;
  const expiresAt = new Date(Date.now() + hours * 3_600_000).toISOString();
  db.prepare('INSERT INTO staff_sessions (token_hash, role, account_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(token), identity.role, identity.accountId, nowIso(), expiresAt);
  db.prepare('DELETE FROM staff_sessions WHERE expires_at < ?').run(nowIso());
  return { token, expiresAt };
}

export function login(db: Db, config: AppConfig, pin: string, clientKey: string): { token: string; expiresAt: string; staff: StaffIdentity } {
  const now = Date.now();
  const state = failures.get(clientKey);
  if (state && state.lockedUntil > now) throw new AppError('RATE_LIMITED', 'Too many incorrect PIN attempts. Try again in a minute.');
  if (!findStoreSettings(db) && !hasAnyAccount(db)) throw new AppError('SETUP_REQUIRED', 'This shop has not been set up yet. Start setup to create the owner account.');

  let staff: StaffIdentity | null = null;
  if (legacyPinActive(db)) {
    if (safeEqual(pin, config.ownerPin)) staff = { role: 'owner', accountId: null, name: 'Owner', legacy: true };
  } else {
    const match = activeAccounts(db).find((a) => pinMatches(pin, a.pin_hash, a.pin_salt));
    if (match) staff = { role: match.role, accountId: match.id, name: match.name, legacy: false };
  }
  if (!staff) {
    const count = (state?.count ?? 0) + 1;
    failures.set(clientKey, { count, lockedUntil: count >= MAX_FAILURES ? now + LOCKOUT_MS : 0 });
    recordAudit(db, { actor: `client:${clientKey}`, action: 'auth.login_failed', entityType: 'staff_session', details: { attempts: count } });
    throw new AppError('UNAUTHORIZED', 'Incorrect PIN');
  }
  failures.delete(clientKey);
  const session = openSession(db, config, staff);
  recordAudit(db, { actor: actorName(staff), action: 'auth.login', entityType: 'staff_session', details: { role: staff.role, expiresAt: session.expiresAt } });
  return { ...session, staff };
}

export function verifyStaffToken(db: Db, token: string): StaffIdentity | null {
  const row = db.prepare(
    `SELECT s.role, s.expires_at, s.account_id, a.name, a.active, a.role AS account_role
     FROM staff_sessions s LEFT JOIN staff_accounts a ON a.id = s.account_id WHERE s.token_hash = ?`,
  ).get(sha256(token)) as { role: StaffRole; expires_at: string; account_id: number | null; name: string | null; active: number | null; account_role: StaffRole | null } | undefined;
  if (!row || row.expires_at < nowIso()) return null;
  if (row.account_id === null) return legacyPinActive(db) ? { role: 'owner', accountId: null, name: 'Owner', legacy: true } : null;
  if (row.active !== 1 || !row.account_role) return null;
  return { role: row.account_role, accountId: row.account_id, name: row.name ?? '', legacy: false };
}

export function logout(db: Db, token: string, staff: StaffIdentity | null): void {
  db.prepare('DELETE FROM staff_sessions WHERE token_hash = ?').run(sha256(token));
  recordAudit(db, { actor: staff ? actorName(staff) : 'staff', action: 'auth.logout', entityType: 'staff_session' });
}

/** How a staff member appears in the audit log, e.g. "owner:Priya" or "owner" for the shared PIN. */
export function actorName(staff: StaffIdentity | null | undefined): string {
  if (!staff) return 'system';
  return staff.legacy ? 'owner' : `${staff.role}:${staff.name}`;
}
