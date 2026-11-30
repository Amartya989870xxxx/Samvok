import request from 'supertest';
import { createApp, createContext } from '../src/app';
import { loadConfig } from '../src/config';
import type { Db } from '../src/db/connection';
import { openDatabase } from '../src/db/connection';
import type { ReasoningProvider } from '../src/reasoning/providers';
import { resetLoginThrottle } from '../src/services/auth';
import { SarvamProvider } from '../src/voice/sarvamProvider';
import { openTestDatabase } from './fixtures/demoStore';

export function makeTestApp(opts: { sarvam?: SarvamProvider; empty?: boolean; db?: Db; reasoning?: { gemini?: ReasoningProvider; groq?: ReasoningProvider } } = {}) {
  resetLoginThrottle();
  const config = loadConfig({
    databasePath: ':memory:', ownerPin: '2468', clientDistPath: '/nonexistent', testPhrasebook: true, providerStartupCheck: false,
    sarvam: { apiKey: null, baseUrl: 'http://sarvam.test', timeoutMs: 1000 },
    reasoning: { gemini: { apiKey: null, model: 'gemini-3.8-flash', baseUrl: 'http://gemini.test' }, groq: { apiKey: null, model: null, baseUrl: 'http://groq.test' }, timeoutMs: 1000 },
  });
  const db = opts.db ?? (opts.empty ? openDatabase(':memory:') : openTestDatabase());
  const ctx = createContext(db, config, opts.sarvam, opts.reasoning);
  const app = createApp(ctx);
  const agent = request(app);
  return { app, db, ctx, agent, config };
}

export function productId(db: Db, sku: string): number {
  const row = db.prepare('SELECT id FROM products WHERE sku = ?').get(sku) as { id: number } | undefined;
  if (!row) throw new Error(`no product ${sku}`);
  return row.id;
}

export function stockOf(db: Db, sku: string): number {
  return (db.prepare('SELECT stock FROM products WHERE sku = ?').get(sku) as { stock: number }).stock;
}

export async function loginAs(agent: ReturnType<typeof request>, pin: string): Promise<{ Authorization: string }> {
  const res = await agent.post('/api/auth/login').send({ pin }).expect(200);
  return { Authorization: `Bearer ${res.body.token as string}` };
}

/** A complete first-run setup through the public API, returning the owner's auth header. */
export async function completeSetup(agent: ReturnType<typeof request>, extra: Record<string, unknown> = {}) {
  const res = await agent.post('/api/setup').send({
    business: { name: 'Meera Textiles', tagline: 'Sarees and more', address: '12 MG Road, Chennai', phone: '+91 98400 00000', openingHours: '10am–9pm, closed Tuesday' },
    owner: { name: 'Meera', pin: '515051' },
    defaultCustomerLanguage: 'ta-IN',
    shopkeeperLanguage: 'hi-IN',
    maxDiscountBps: 1000,
    shopkeepersCanApproveDiscounts: true,
    products: [
      { name: 'Blue Shirt', category: 'shirt', colour: 'blue', size: 'M', pricePaise: 50000, stock: 4 },
      { name: 'Blue Shirt', category: 'shirt', colour: 'blue', size: 'L', pricePaise: 50000, stock: 1 },
      { name: 'Silk Saree', category: 'saree', colour: 'red', size: 'Free Size', pricePaise: 250000, stock: 2 },
    ],
    employees: [{ name: 'Ravi', pin: '7272' }],
    ...extra,
  }).expect(201);
  return { owner: { Authorization: `Bearer ${res.body.token as string}` }, body: res.body };
}
