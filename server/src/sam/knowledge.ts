import type { Db } from '../db/connection';
import { AppError } from '../lib/errors';
import { nowIso } from '../lib/time';
import { formatBps } from '../../../shared/money';
import { findStoreSettings } from '../services/store';
import { GUIDES } from './guides';

/**
 * Lightweight retrieval for SAM over SQLite FTS5 (porter stemming). Sources:
 * built-in guides, the shop's own details, and policies/FAQs the owner writes.
 * It is for guidance and policy text only; products, prices, stock and orders
 * are always answered from structured SQL queries, never from this index.
 */

export type KnowledgeSource = 'guide' | 'business' | 'policy' | 'faq' | 'info';
export interface KnowledgeDoc { id: number; kind: 'policy' | 'faq' | 'info'; title: string; body: string; active: boolean; createdAt: string; updatedAt: string }
export interface KnowledgeHit { id: string; source: KnowledgeSource; title: string; body: string; snippet: string; destination?: string }

interface DocRow { id: number; kind: KnowledgeDoc['kind']; title: string; body: string; active: number; created_at: string; updated_at: string }
const mapDoc = (r: DocRow): KnowledgeDoc => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, active: r.active === 1, createdAt: r.created_at, updatedAt: r.updated_at });

function businessText(db: Db): { title: string; body: string } | null {
  const s = findStoreSettings(db);
  if (!s) return null;
  const lines = [
    `${s.name}${s.tagline ? ` – ${s.tagline}` : ''}.`,
    s.address && `Address: ${s.address}.`,
    s.phone && `Phone: ${s.phone}.`,
    s.openingHours && `Opening hours: ${s.openingHours}.`,
    `Discounts: up to ${formatBps(s.maxDiscountBps)}, only with ${s.shopkeepersCanApproveDiscounts ? 'shopkeeper or owner' : 'owner'} approval.`,
    'Payment is made at the counter.',
  ].filter(Boolean);
  return { title: `About ${s.name}`, body: lines.join(' ') };
}

/** Rebuilds the whole index (the corpus is small). Call after any source changes. */
export function rebuildKnowledgeIndex(db: Db): void {
  db.exec('DELETE FROM knowledge_index');
  const insert = db.prepare('INSERT INTO knowledge_index (doc_key, source, title, body) VALUES (?, ?, ?, ?)');
  for (const g of GUIDES) insert.run(g.key, 'guide', g.title, g.body);
  const biz = businessText(db);
  if (biz) insert.run('business:store', 'business', biz.title, biz.body);
  for (const d of listKnowledgeDocs(db).filter((x) => x.active)) insert.run(`doc:${d.id}`, d.kind, d.title, d.body);
}

const STOPWORDS = new Set(('a an and are as at be but by can could do does explain for from get give go has have help how i if in into is it its '
  + 'know like me my need new of on or our please samvok sam should show so tell than that the their them then there this to us want was we what '
  + 'when where which who why will with would you your').split(' '));

/** Turns free text into a safe FTS5 query: quoted terms (prefix match) joined by OR. */
export function toFtsQuery(text: string): string | null {
  const terms = [...new Set(text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [])]
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t)).slice(0, 10);
  // Short words match exactly (porter-stemmed); longer ones also as prefixes ("approv" → approve, approval).
  return terms.length ? terms.map((t) => `"${t.replace(/"/g, '')}"${t.length >= 5 ? '*' : ''}`).join(' OR ') : null;
}

export function searchKnowledge(db: Db, query: string, limit = 3): KnowledgeHit[] {
  const fts = toFtsQuery(query);
  if (!fts) return [];
  const rows = db.prepare(
    `SELECT doc_key, source, title, body, snippet(knowledge_index, 3, '', '', '…', 24) AS snippet
     FROM knowledge_index WHERE knowledge_index MATCH ? ORDER BY bm25(knowledge_index, 0, 0, 8.0, 1.0) LIMIT ?`,
  ).all(fts, limit) as { doc_key: string; source: KnowledgeSource; title: string; body: string; snippet: string }[];
  return rows.map((r) => ({
    id: r.doc_key, source: r.source, title: r.title, body: r.body, snippet: r.snippet,
    destination: GUIDES.find((g) => g.key === r.doc_key)?.destination,
  }));
}

export function listKnowledgeDocs(db: Db): KnowledgeDoc[] {
  return (db.prepare('SELECT * FROM knowledge_docs ORDER BY kind, title').all() as unknown as DocRow[]).map(mapDoc);
}

export function saveKnowledgeDoc(db: Db, input: { id?: number; kind: KnowledgeDoc['kind']; title: string; body: string; active?: boolean }): KnowledgeDoc {
  const now = nowIso();
  let id = input.id;
  if (id) {
    const res = db.prepare('UPDATE knowledge_docs SET kind = ?, title = ?, body = ?, active = ?, updated_at = ? WHERE id = ?')
      .run(input.kind, input.title, input.body, input.active === false ? 0 : 1, now, id);
    if (Number(res.changes) === 0) throw new AppError('NOT_FOUND', 'Document not found');
  } else {
    id = Number(db.prepare('INSERT INTO knowledge_docs (kind, title, body, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
      .run(input.kind, input.title, input.body, now, now).lastInsertRowid);
  }
  rebuildKnowledgeIndex(db);
  return mapDoc(db.prepare('SELECT * FROM knowledge_docs WHERE id = ?').get(id) as unknown as DocRow);
}

export function deleteKnowledgeDoc(db: Db, id: number): void {
  const res = db.prepare('DELETE FROM knowledge_docs WHERE id = ?').run(id);
  if (Number(res.changes) === 0) throw new AppError('NOT_FOUND', 'Document not found');
  rebuildKnowledgeIndex(db);
}
