import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { backupDatabase, BUSINESS_TABLES, resetBusinessData } from '../src/db/businessReset';
import { openDatabase } from '../src/db/connection';
import { LATEST_VERSION } from '../src/db/migrations';
import { searchKnowledge } from '../src/sam/knowledge';
import { seedDemoStore } from './fixtures/demoStore';
import { makeTestApp } from './helpers';

const count = (db: DatabaseSync, t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
const schema = (db: DatabaseSync) => db.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();

describe('business data reset', () => {
  it('backs up first, removes every business record, keeps schema, indexes and migration version', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'samvok-reset-'));
    const file = path.join(dir, 'samvok.db');
    const db = openDatabase(file);
    seedDemoStore(db);
    // Some activity: a conversation, a message and an audit entry.
    const t = makeTestApp({ db });
    const s = await t.agent.post('/api/conversation/sessions').send({ customerLanguage: 'en-IN' }).expect(201);
    await t.agent.post('/api/conversation/turn').set({ 'x-session-id': s.body.snapshot.session.id, 'x-customer-token': s.body.customerToken })
      .send({ sessionId: s.body.snapshot.session.id, speaker: 'customer', text: 'I want two blue shirts in size L', language: 'en-IN' }).expect(200);
    const schemaBefore = schema(db);
    const productsBefore = count(db, 'products');

    const backup = backupDatabase(db, path.join(dir, 'backups', 'before.db'));
    const removed = resetBusinessData(db);

    for (const table of BUSINESS_TABLES) expect(count(db, table), table).toBe(0);
    expect(removed.products).toBe(productsBefore);
    expect(removed.conversation_messages).toBeGreaterThan(0);
    expect(schema(db)).toEqual(schemaBefore);
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(LATEST_VERSION);
    expect(searchKnowledge(db, 'approve a discount')[0]?.id).toBe('guide:approve-discount'); // built-in guides remain
    expect(searchKnowledge(db, 'Sharma Cloth House')).toEqual([]); // no shop details remain

    // The backup is a complete copy of the data as it was.
    const copy = new DatabaseSync(backup, { readOnly: true });
    expect(count(copy, 'products')).toBe(productsBefore);
    expect((copy.prepare('SELECT name FROM store_settings').get() as { name: string }).name).toBe('Sharma Cloth House');
    copy.close();
    expect(() => backupDatabase(db, backup)).toThrow(/already exists/); // never overwrites a backup

    // The app now shows first-run setup and a new owner can create a business.
    expect((await t.agent.get('/api/store').expect(200)).body).toMatchObject({ store: null, setup: { setupRequired: true } });
    await t.agent.post('/api/auth/login').send({ pin: '2468' }).expect(409);
  });

  it('reopening the database after a reset does not recreate any data', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'samvok-reset-'));
    const file = path.join(dir, 'samvok.db');
    const db = openDatabase(file);
    seedDemoStore(db);
    resetBusinessData(db);
    db.close();
    const again = openDatabase(file);
    for (const table of BUSINESS_TABLES) expect(count(again, table)).toBe(0);
  });
});
