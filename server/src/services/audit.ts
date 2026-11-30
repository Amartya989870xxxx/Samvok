import type { Db } from '../db/connection';
import type { AuditLogEntry } from '../../../shared/types';
import { nowIso } from '../lib/time';

export function recordAudit(
  db: Db,
  entry: { actor: string; action: string; entityType: string; entityId?: string | number | null; details?: unknown },
): void {
  db.prepare(
    'INSERT INTO audit_logs (actor, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    entry.actor,
    entry.action,
    entry.entityType,
    entry.entityId == null ? null : String(entry.entityId),
    JSON.stringify(entry.details ?? {}),
    nowIso(),
  );
}

interface AuditRow { id: number; actor: string; action: string; entity_type: string; entity_id: string | null; details_json: string; created_at: string }

export function listAudit(db: Db, limit = 100): AuditLogEntry[] {
  const rows = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?').all(limit) as unknown as AuditRow[];
  return rows.map((r) => ({
    id: r.id,
    actor: r.actor,
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    details: JSON.parse(r.details_json),
    createdAt: r.created_at,
  }));
}
