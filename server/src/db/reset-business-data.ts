/**
 * Backs up the database, then removes all business data so Samvok starts at first-run setup.
 *   node dist/server/reset-business-data.js --confirm          (Docker / production build)
 *   npm run data:reset -- --confirm                            (local development)
 * Without --confirm nothing is changed. Backups are written next to the database in ./backups/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config';
import { openDatabase } from './connection';
import { backupDatabase, resetBusinessData } from './businessReset';

if (fs.existsSync('.env')) process.loadEnvFile('.env');
const { databasePath } = loadConfig();
if (!fs.existsSync(databasePath)) { console.log(`No database at ${databasePath}; nothing to reset.`); process.exit(0); }
if (!process.argv.includes('--confirm')) {
  console.log(`This would back up ${databasePath} and then delete ALL business data in it (shop, products, conversations, orders, accounts, activity).`);
  console.log('Run again with --confirm to proceed.');
  process.exit(1);
}
const db = openDatabase(databasePath);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = backupDatabase(db, path.join(path.dirname(databasePath), 'backups', `before-reset-${stamp}.db`));
console.log(`Backup written: ${backup}`);
const removed = resetBusinessData(db);
db.close();
console.log(`Removed rows: ${Object.entries(removed).map(([t, n]) => `${t}=${n}`).join(', ')}`);
console.log('Business data cleared. The next visit shows first-run setup.');
