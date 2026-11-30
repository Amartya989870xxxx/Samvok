import type { DatabaseSync } from 'node:sqlite';
import { SCHEMA_SQL } from './schema';

/**
 * Ordered, forward-only migrations keyed by PRAGMA user_version. Each runs once,
 * inside a transaction, and never deletes business data. Databases created by
 * earlier Samvok builds are at version 1 and are upgraded in place.
 */
export const MIGRATIONS: { version: number; name: string; up: (db: DatabaseSync) => void }[] = [
  { version: 1, name: 'initial schema', up: (db) => db.exec(SCHEMA_SQL) },
  {
    version: 2,
    name: 'accounts, roles, onboarding, knowledge base, SAM proposals',
    up: (db) => db.exec(`
      ALTER TABLE store_settings ADD COLUMN address TEXT NOT NULL DEFAULT '';
      ALTER TABLE store_settings ADD COLUMN phone TEXT NOT NULL DEFAULT '';
      ALTER TABLE store_settings ADD COLUMN opening_hours TEXT NOT NULL DEFAULT '';
      ALTER TABLE store_settings ADD COLUMN low_stock_threshold INTEGER NOT NULL DEFAULT 3 CHECK (low_stock_threshold BETWEEN 0 AND 1000);
      ALTER TABLE store_settings ADD COLUMN shopkeepers_can_approve_discounts INTEGER NOT NULL DEFAULT 1 CHECK (shopkeepers_can_approve_discounts IN (0, 1));
      ALTER TABLE store_settings ADD COLUMN sam_reasoning TEXT NOT NULL DEFAULT 'auto' CHECK (sam_reasoning IN ('auto', 'deterministic'));
      ALTER TABLE store_settings ADD COLUMN setup_completed_at TEXT;

      CREATE TABLE staff_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('owner', 'shopkeeper')),
        pin_hash TEXT NOT NULL,
        pin_salt TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- Sessions gain a role choice and the account they belong to (NULL = legacy shared PIN).
      CREATE TABLE staff_sessions_v2 (
        token_hash TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('owner', 'shopkeeper')),
        account_id INTEGER REFERENCES staff_accounts(id),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      INSERT INTO staff_sessions_v2 (token_hash, role, account_id, created_at, expires_at)
        SELECT token_hash, role, NULL, created_at, expires_at FROM staff_sessions;
      DROP TABLE staff_sessions;
      ALTER TABLE staff_sessions_v2 RENAME TO staff_sessions;

      CREATE TABLE knowledge_docs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK (kind IN ('policy', 'faq', 'info')),
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      -- Full-text index rebuilt from guides, business details and knowledge_docs.
      CREATE VIRTUAL TABLE knowledge_index USING fts5(doc_key UNINDEXED, source UNINDEXED, title, body, tokenize = 'porter unicode61');

      CREATE TABLE sam_proposals (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled', 'expired', 'failed')),
        created_by_role TEXT NOT NULL,
        created_by_account INTEGER,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        decided_at TEXT,
        result_json TEXT
      );
    `),
  },
];

MIGRATIONS.push({
  version: 3,
  name: 'message handling (automatic reply vs shopkeeper needed)',
  up: (db) => db.exec(`
    ALTER TABLE conversation_messages ADD COLUMN handling TEXT CHECK (handling IS NULL OR handling IN
      ('sam_answered', 'needs_shopkeeper', 'clarification', 'routed_for_approval', 'awaiting_confirmation', 'shopkeeper_reply'));
  `),
});

export const LATEST_VERSION = MIGRATIONS.at(-1)!.version;

export function migrate(db: DatabaseSync): { from: number; to: number } {
  const from = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (const m of MIGRATIONS) {
    if (m.version <= from) continue;
    db.exec('BEGIN');
    try {
      m.up(db);
      db.exec(`PRAGMA user_version = ${m.version}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${m.version} (${m.name}) failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { from, to: Math.max(from, LATEST_VERSION) };
}
