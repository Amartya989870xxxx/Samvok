/** Deletes the local database file. The next start creates an empty database and shows onboarding. */
import fs from 'node:fs';
import { loadConfig } from '../config';

const { databasePath } = loadConfig();
for (const suffix of ['', '-wal', '-shm']) {
  const file = databasePath + suffix;
  if (fs.existsSync(file)) fs.rmSync(file);
}
console.log(`Removed ${databasePath}. The next start begins with an empty database and the setup guide.`);
