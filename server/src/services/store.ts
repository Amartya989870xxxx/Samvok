import type { Db } from '../db/connection';
import type { LanguageCode, StoreSettings } from '../../../shared/types';
import { AppError } from '../lib/errors';
import { nowIso } from '../lib/time';
import { recordAudit } from './audit';

/** Hard ceiling for the configurable discount (50%); also enforced by a CHECK constraint. */
export const MAX_CONFIGURABLE_DISCOUNT_BPS = 5000;

interface Row {
  name: string; tagline: string; shopkeeper_language: string; default_customer_language: string; max_discount_bps: number;
  address: string; phone: string; opening_hours: string; low_stock_threshold: number; shopkeepers_can_approve_discounts: number;
  sam_reasoning: string; setup_completed_at: string | null; updated_at: string;
}

function map(row: Row): StoreSettings {
  return {
    name: row.name,
    tagline: row.tagline,
    shopkeeperLanguage: row.shopkeeper_language as LanguageCode,
    defaultCustomerLanguage: row.default_customer_language as LanguageCode,
    maxDiscountBps: row.max_discount_bps,
    address: row.address,
    phone: row.phone,
    openingHours: row.opening_hours,
    lowStockThreshold: row.low_stock_threshold,
    shopkeepersCanApproveDiscounts: row.shopkeepers_can_approve_discounts === 1,
    samReasoning: row.sam_reasoning === 'deterministic' ? 'deterministic' : 'auto',
    setupCompletedAt: row.setup_completed_at,
    updatedAt: row.updated_at,
  };
}

/** The store, or null on a fresh database that has not been set up yet. */
export function findStoreSettings(db: Db): StoreSettings | null {
  const row = db.prepare('SELECT * FROM store_settings WHERE id = 1').get() as unknown as Row | undefined;
  return row ? map(row) : null;
}

export function getStoreSettings(db: Db): StoreSettings {
  const store = findStoreSettings(db);
  if (!store) throw new AppError('SETUP_REQUIRED', 'This shop has not been set up yet. The owner needs to complete setup first.');
  return store;
}

export type StoreInput = Pick<StoreSettings, 'name' | 'tagline' | 'shopkeeperLanguage' | 'defaultCustomerLanguage' | 'maxDiscountBps' | 'address' | 'phone' | 'openingHours' | 'lowStockThreshold' | 'shopkeepersCanApproveDiscounts' | 'samReasoning'>;

function validate(s: Partial<StoreInput>): void {
  if (s.maxDiscountBps !== undefined && (!Number.isInteger(s.maxDiscountBps) || s.maxDiscountBps < 0 || s.maxDiscountBps > MAX_CONFIGURABLE_DISCOUNT_BPS)) {
    throw new AppError('VALIDATION_ERROR', `Maximum discount must be between 0% and ${MAX_CONFIGURABLE_DISCOUNT_BPS / 100}%`);
  }
  if (s.lowStockThreshold !== undefined && (!Number.isInteger(s.lowStockThreshold) || s.lowStockThreshold < 0 || s.lowStockThreshold > 1000)) {
    throw new AppError('VALIDATION_ERROR', 'Low-stock warning level must be between 0 and 1000');
  }
}

/** Creates the store during first-run setup. Fails if one already exists. */
export function createStore(db: Db, input: StoreInput, actor: string): StoreSettings {
  if (findStoreSettings(db)) throw new AppError('CONFLICT', 'This shop is already set up');
  validate(input);
  const now = nowIso();
  db.prepare(
    `INSERT INTO store_settings (id, name, tagline, shopkeeper_language, default_customer_language, max_discount_bps, address, phone, opening_hours,
       low_stock_threshold, shopkeepers_can_approve_discounts, sam_reasoning, setup_completed_at, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(input.name, input.tagline, input.shopkeeperLanguage, input.defaultCustomerLanguage, input.maxDiscountBps, input.address, input.phone,
    input.openingHours, input.lowStockThreshold, input.shopkeepersCanApproveDiscounts ? 1 : 0, input.samReasoning, now, now);
  recordAudit(db, { actor, action: 'store.created', entityType: 'store', entityId: 1, details: { name: input.name } });
  return getStoreSettings(db);
}

export function updateStoreSettings(db: Db, patch: Partial<StoreInput>, actor: string): StoreSettings {
  const current = getStoreSettings(db);
  validate(patch);
  const next = { ...current, ...patch };
  db.prepare(
    `UPDATE store_settings SET name = ?, tagline = ?, shopkeeper_language = ?, default_customer_language = ?, max_discount_bps = ?, address = ?, phone = ?,
       opening_hours = ?, low_stock_threshold = ?, shopkeepers_can_approve_discounts = ?, sam_reasoning = ?, updated_at = ? WHERE id = 1`,
  ).run(next.name, next.tagline, next.shopkeeperLanguage, next.defaultCustomerLanguage, next.maxDiscountBps, next.address, next.phone,
    next.openingHours, next.lowStockThreshold, next.shopkeepersCanApproveDiscounts ? 1 : 0, next.samReasoning, nowIso());
  recordAudit(db, { actor, action: 'store.settings_updated', entityType: 'store', entityId: 1, details: { changes: patch } });
  return getStoreSettings(db);
}
