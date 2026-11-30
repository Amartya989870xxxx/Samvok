import { beforeEach, describe, expect, it } from 'vitest';
import type { ConversationSnapshot } from '../../shared/types';
import { createContext } from '../src/app';
import { loadConfig } from '../src/config';
import { openDatabase } from '../src/db/connection';
import { answerFor } from '../src/sam/samService';
import { loginAs, makeTestApp } from './helpers';

type T = ReturnType<typeof makeTestApp>;
let t: T;
beforeEach(() => { t = makeTestApp(); });

async function start(customerLanguage = 'en-IN') {
  const res = await t.agent.post('/api/conversation/sessions').send({ customerLanguage }).expect(201);
  const sessionId = res.body.snapshot.session.id as string;
  const headers = { 'x-session-id': sessionId, 'x-customer-token': res.body.customerToken as string };
  const say = async (text: string) => (await t.agent.post('/api/conversation/turn').set(headers).send({ sessionId, speaker: 'customer', text, language: customerLanguage }).expect(200)).body.snapshot as ConversationSnapshot;
  return { sessionId, headers, say };
}

describe('automatic SAM answers versus shopkeeper hand-over', () => {
  it('a product question is answered automatically from the database and labelled as such', async () => {
    const { say } = await start();
    const s = await say('How much is the blue shirt in size L?');
    const [customer, reply] = s.messages.slice(-2);
    expect(customer!.handling).toBe('sam_answered');
    expect(reply).toMatchObject({ speaker: 'assistant', handling: 'sam_answered' });
    expect(reply!.forCustomer!.text).toBe('The Blue Cotton Shirt in size L costs ₹800.');
    expect(s.state).toEqual({ state: 'sam_answered', reason: 'SAM answered automatically from the shop’s records' });
  });

  it('prices come from SQLite at the moment of asking', async () => {
    const { say } = await start();
    t.db.prepare("UPDATE products SET price_paise = 85500 WHERE sku = 'SHIR-BLU-L'").run();
    const s = await say('How much is the blue shirt in size L?');
    expect(s.messages.at(-1)!.forCustomer!.text).toBe('The Blue Cotton Shirt in size L costs ₹855.');
  });

  it('an unrelated question is handed to the shopkeeper, not answered from the previous product', async () => {
    const { say } = await start();
    await say('Show me leather jackets under 2000');
    const s = await say('Do you have a washroom?');
    const [customer, reply] = s.messages.slice(-2);
    expect(customer!.handling).toBe('needs_shopkeeper');
    expect(reply!.forCustomer!.text).toBe('I have passed your question to the shopkeeper. They will reply to you here shortly.');
    expect(reply!.forCustomer!.text).not.toMatch(/jacket/i);
    expect(reply!.products).toEqual([]);
    expect(s.state.state).toBe('waiting_for_shopkeeper');
  });

  it('does not repeat the hand-over message while the shopkeeper has not replied', async () => {
    const { say } = await start();
    await say('Can I pay with a card?');
    const before = (await say('Is parking available nearby?')).messages;
    expect(before.filter((m) => m.speaker === 'assistant' && m.handling === 'needs_shopkeeper')).toHaveLength(1);
    expect(before.at(-1)).toMatchObject({ speaker: 'customer', handling: 'needs_shopkeeper' });
  });

  it('the shopkeeper’s reply resolves the wait and is kept separate from SAM’s answers', async () => {
    const { say, sessionId } = await start('ta-IN');
    await say('நாளை மழை பெய்யுமா?'); // untranslatable without a translation service → handed over
    const staff = await loginAs(t.agent, '2468');
    const r = await t.agent.post('/api/conversation/turn').set(staff).send({ sessionId, speaker: 'shopkeeper', text: 'Thank you, please visit again.', language: 'en-IN' }).expect(200);
    const s = r.body.snapshot as ConversationSnapshot;
    expect(s.messages.at(-1)).toMatchObject({ speaker: 'shopkeeper', handling: 'shopkeeper_reply', original: { text: 'Thank you, please visit again.', language: 'en-IN' } });
    expect(s.messages.at(-1)!.forCustomer!.text).toBe('நன்றி, மீண்டும் வாருங்கள்.'); // original and translation kept separately
    expect(s.state).toMatchObject({ state: 'sam_answered', reason: 'The shopkeeper replied' });
  });

  it('clarification, approval and confirmation states are distinct', async () => {
    const { say, headers, sessionId } = await start();
    expect((await say('I want a shirt')).state.state).toBe('clarification_required');
    await say('I want two blue shirts in size L');
    const d = await t.agent.post('/api/discount-requests').set(headers).send({ sessionId, requestedBps: 500 }).expect(201);
    expect((await t.agent.get(`/api/conversation/sessions/${sessionId}`).set(headers).expect(200)).body.snapshot.state).toEqual({ state: 'waiting_for_shopkeeper', reason: 'A discount request needs a decision' });
    const staff = await loginAs(t.agent, '2468');
    await t.agent.post(`/api/discount-requests/${d.body.request.id}/decision`).set(staff).send({ decision: 'reject' }).expect(200);
    expect((await say('Please prepare my order.')).state.state).toBe('awaiting_customer_confirmation');
  });
});

describe('production configuration contains no demo content', () => {
  it('no demo phrases, no phrasebook translation, no store until setup', async () => {
    const ctx = createContext(openDatabase(':memory:'), loadConfig({ databasePath: ':memory:', sarvam: { apiKey: null, baseUrl: 'http://x', timeoutMs: 100 }, reasoning: { gemini: { apiKey: null, model: 'm', baseUrl: 'http://g' }, groq: { apiKey: null, model: null, baseUrl: 'http://q' }, timeoutMs: 100 } }));
    expect(ctx.voice.status().demoPhrases).toEqual([]);
    expect(await ctx.voice.translate('Do you have blue shirts?', 'en-IN', 'hi-IN')).toMatchObject({ status: 'unsupported', text: null });
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM products').get()).toEqual({ n: 0 });
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM store_settings').get()).toEqual({ n: 0 });
  });
});

describe('SAM short answers', () => {
  const catalogue = { categories: ['shirt', 'jacket'], colours: ['blue', 'green'] };
  it.each([
    ['price', '2,499 rupees', 249_900], ['price', '₹1,250.50', 125_050], ['price', '450', 45_000], ['price', 'about four hundred', null],
    ['size', 'M', 'M'], ['size', 'size XL', 'XL'], ['size', 'free size', 'Free Size'], ['size', 'it is large', 'L'],
    ['colour', 'green', 'green'], ['colour', 'navy blue', 'navy blue'], ['quantity', '20', 20], ['quantity', 'lots', null],
  ] as const)('%s ← "%s"', (field, text, expected) => {
    expect(answerFor(field, text, catalogue)).toBe(expected);
  });
});
