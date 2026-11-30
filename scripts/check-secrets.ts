/**
 * Checks that no secret value from .env appears in the built client bundle or in
 * any git-tracked/staged file. Prints only pass/fail and file names, never values.
 *   npm run check:secrets
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PIN)$/;
const secrets: { name: string; value: string }[] = [];
if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || !SECRET_NAME.test(m[1]!)) continue;
    const value = m[2]!.replace(/^['"]|['"]$/g, '');
    if (value.length >= 8) secrets.push({ name: m[1]!, value });
  }
}

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

let gitFiles: string[] = [];
try { gitFiles = execSync('git ls-files --cached --others --exclude-standard', { encoding: 'utf8' }).split('\n').filter(Boolean); } catch { /* not a git repository */ }

const problems: string[] = [];
const scan = (label: string, files: string[]) => {
  for (const f of files) {
    if (!fs.existsSync(f) || fs.statSync(f).size > 20_000_000) continue;
    const text = fs.readFileSync(f, 'latin1');
    for (const s of secrets) if (text.includes(s.value)) problems.push(`${label}: ${f} contains the value of ${s.name}`);
  }
};
scan('client bundle', walk('dist/client'));
scan('git', gitFiles);
const trackedEnv = gitFiles.filter((f) => /(^|\/)\.env($|\.)/.test(f) && !f.endsWith('.env.example'));
for (const f of trackedEnv) problems.push(`git: ${f} would be committed`);
const trackedDb = gitFiles.filter((f) => /\.(db|sqlite)(-wal|-shm)?$/.test(f) || f.startsWith('backups/') || f.startsWith('data/'));
for (const f of trackedDb) problems.push(`git: database file ${f} would be committed`);

console.log(`Checked ${secrets.length} secret value(s) against ${walk('dist/client').length} bundle file(s) and ${gitFiles.length} git file(s).`);
if (problems.length) { problems.forEach((p) => console.log(`FAIL ${p}`)); process.exitCode = 1; }
else console.log('PASS no secret values in the client bundle or in files git would commit; no .env or database files included.');
