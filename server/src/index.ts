import fs from 'node:fs';
import { createApp, createContext } from './app';
import { loadConfig } from './config';
import { openDatabase } from './db/connection';
import { setupStatus } from './routes/system';
import { summarise, verifyProviders } from './services/providerHealth';

// Local runs: load ./.env if present (Docker passes env via compose instead).
if (fs.existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();
const db = openDatabase(config.databasePath);
const ctx = createContext(db, config);
const app = createApp(ctx);

const server = app.listen(config.port, () => {
  const voice = ctx.voice.status();
  const reasoning = ctx.reasoning.status();
  const setup = setupStatus(ctx);
  console.log(`[samvok] listening on http://localhost:${config.port}`);
  console.log(`[samvok] database: ${config.databasePath} (schema v${(db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version})`);
  console.log(`[samvok] voice: ${voice.sarvamConfigured ? 'Sarvam configured' : 'SARVAM_API_KEY not set – voice service unavailable (browser speech on supported devices, typing always works)'}`);
  console.log(`[samvok] SAM reasoning: ${reasoning.gemini.configured ? `Gemini ${reasoning.gemini.model}` : 'Gemini not configured'}; ${reasoning.groq.configured ? `Groq ${reasoning.groq.model}` : 'Groq not configured'}; Samvok rules always available`);
  if (setup.setupRequired) console.log(`[samvok] no shop set up yet – open http://localhost:${config.port}/setup`);
  if (config.providerStartupCheck && (voice.sarvamConfigured || reasoning.available)) {
    verifyProviders(ctx).then((s) => summarise(s).forEach((l) => console.log(`[samvok] provider check · ${l}`)))
      .catch(() => console.log('[samvok] provider check could not run'));
  }
  if (setup.setupRequired) { /* logged above */ } else if (setup.legacyPin) console.log(`[samvok] shared ${config.usingDemoPin ? 'demo PIN 2468' : 'OWNER_PIN'} active until the owner creates an account (Owner mode → Employees). Not production security.`);
});

function shutdown(signal: string) {
  console.log(`[samvok] ${signal} received, shutting down`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
