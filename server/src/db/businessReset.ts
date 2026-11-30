import fs from 'node:fs';
import path from 'node:path';
import type { Db } from './connection';
import { transaction } from './connection';
import { rebuildKnowledgeIndex } from '../sam/knowledge';

/** Business-data tables, children first so foreign keys are never violated. */
export const BUSINESS_TABLES = [
  'order_items', 'orders', 'discount_requests', 'conversation_messages', 'conversation_sessions',
  'sam_proposals', 'knowledge_docs', 'staff_sessions', 'staff_accounts', 'products', 'store_settings', 'audit_logs',
] as const;

/** Consistent copy of a live database (works while it is open, including WAL). */
export function backupDatabase(db: Db, targetFile: string): string {
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  if (fs.existsSync(targetFile)) throw new Error(`Backup target already exists: ${targetFile}`);
  db.exec(`VACUUM INTO '${targetFile.replace(/'/g, "''")}'`);
  return targetFile;
}

/**
 * Removes every business record (shop, products, conversations, baskets, discounts,
 * orders, accounts, sessions, activity log) so the next visit shows first-run setup.
 * Keeps the schema, migration version, indexes and constraints. Call only after a backup.
 */
export function resetBusinessData(db: Db): Record<string, number> {
  const removed: Record<string, number> = {};
  transaction(db, () => {
    for (const table of BUSINESS_TABLES) {
      removed[table] = Number(db.prepare(`DELETE FROM ${table}`).run().changes);
    }
    db.prepare(`DELETE FROM sqlite_sequence WHERE name IN (${BUSINESS_TABLES.map(() => '?').join(',')})`).run(...BUSINESS_TABLES);
  });
  rebuildKnowledgeIndex(db); // built-in guides only; no shop details remain
  return removed;
}
