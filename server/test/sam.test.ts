import { describe, expect, it, vi } from 'vitest';
import type { SamTurnResponse } from '../../shared/types';
import { interpretDeterministic } from '../src/conversation/../sam/interpret';
import { searchKnowledge } from '../src/sam/knowledge';
import { GeminiProvider, GroqProvider } from '../src/reasoning/providers';
import { completeSetup, loginAs, makeTestApp, productId, stockOf } from './helpers';

const catalogue = { categories: ['shirt', 'trousers', 'jeans', 'saree', 'jacket'], colours: ['blue', 'black', 'red'] };
type T = ReturnType<typeof makeTestApp>;
const ask = async (t: T, text: string, auth: Record<string, string> = {}, extra: Record<string, unknown> = {}) =>
  (await t.agent.post('/api/sam/turn').set(auth).send({ text, language: 'en-IN', ...extra }).expect(200)).body as SamTurnResponse;

describe('SAM deterministic understanding', () => {
  it.each([
    ['Take me to inventory.', { tool: 'navigate', destination: 'inventory' }],
    ['Open the approvals page', { tool: 'navigate', destination: 'approvals' }],
    ['Go to customer mode', { tool: 'navigate', destination: 'customer' }],
    ['Help me add a product.', { tool: 'help', destination: 'inventory' }],
    ['How many shirts are available?', { tool: 'stock_query', category: 'shirt' }],
    ['How many blue shirts in size L do we have?', { tool: 'stock_query', category: 'shirt', colour: 'blue', size: 'L' }],
    ["Show today's orders.", { tool: 'list_orders', period: 'today' }],
    ['Which products are running low?', { tool: 'low_stock' }],
    ['Explain how to approve a discount.', { tool: 'help' }],
    ['Add 20 blue shirts at ₹450 each.', { tool: 'propose_add_stock', category: 'shirt', colour: 'blue', quantity: 20, unitPricePaise: 45000 }],
    ['Restock 5 black jeans size L', { tool: 'propose_add_stock', category: 'jeans', colour: 'black', size: 'L', quantity: 5, unitPricePaise: null }],
    ['Any pending discount requests?', { tool: 'pending_approvals' }],
    ['Give me a tour', { tool: 'start_tour' }],
    ['Have you got blue shirts?', { tool: 'stock_query', category: 'shirt', colour: 'blue' }],
    ['The weather is lovely', { tool: 'unknown' }],
  ])('%s', (text, expected) => {
    expect(interpretDeterministic(text, catalogue)).toMatchObject(expected);
  });

  it('never reads a PIN or price as the quantity', () => {
    expect(interpretDeterministic('My PIN is 5150, add blue shirts at 450', catalogue)).toMatchObject({ quantity: null, unitPricePaise: 45000 });
  });
});

describe('SAM answers from the database, with permissions', () => {
  it('"How many shirts are available?" sums real stock', async () => {
    const t = makeTestApp();
    const r = await ask(t, 'How many shirts are available?');
    const expected = (t.db.prepare("SELECT SUM(stock) AS n FROM products WHERE category = 'shirt' AND active = 1").get() as { n: number }).n;
    expect(r.reply.text).toMatch(new RegExp(`^There are ${expected} shirts in stock\\. Blue Cotton Shirt: S 0, M 8, L 5, XL 3; White Formal Shirt: M 10, L 7, XL 2\\.$`));
    expect(r.reasoning).toEqual({ provider: 'deterministic', model: null, fallbackReason: 'No reasoning provider configured' });
  });

  it('navigation returns a route; owner screens say a PIN is needed', async () => {
    const t = makeTestApp();
    const r = await ask(t, 'Take me to inventory');
    expect(r.action).toEqual({ type: 'navigate', to: '/owner?tab=inventory', label: 'Inventory', auto: true });
    expect(r.reply.text).toBe('Opening Inventory. It is in Owner mode, so you will be asked for the owner PIN.');
  });

  it("today's orders, low stock and approvals are staff-only", async () => {
    const t = makeTestApp();
    for (const q of ["Show today's orders", 'Which products are running low?', 'Any pending discount requests?']) {
      expect((await ask(t, q)).reply.text).toMatch(/only visible to shop staff/);
    }
    const owner = await loginAs(t.agent, '2468');
    expect((await ask(t, "Show today's orders", owner)).reply.text).toBe('There are no orders today yet.');
    const low = await ask(t, 'Which products are running low?', owner);
    expect(low.reply.text).toMatch(/^Out of stock: Blue Cotton Shirt size S, Blue Denim Jeans size XL, Brown Leather Jacket size XL\. Running low: /);
    expect(low.reply.text).toMatch(/Tan Biker Leather Jacket size M \(1 left\)/);
  });

  it('"Explain how to approve a discount" cites the built-in guide', async () => {
    const t = makeTestApp();
    const r = await ask(t, 'Explain how to approve a discount.');
    expect(r.sources[0]).toEqual({ id: 'guide:approve-discount', title: 'How to approve a discount', source: 'guide' });
    expect(r.reply.text).toMatch(/^When a customer asks for a discount/);
    expect(r.action).toMatchObject({ type: 'navigate', to: '/owner?tab=approvals', auto: false });
  });

  it('answers shop policy questions from documents the owner wrote, and cites them', async () => {
    const t = makeTestApp();
    const owner = await loginAs(t.agent, '2468');
    await t.agent.post('/api/knowledge').set(owner).send({ kind: 'policy', title: 'Returns and exchanges', body: 'Unworn items can be exchanged within 7 days with the bill. Sale items cannot be returned.' }).expect(201);
    const r = await ask(t, 'What is your return policy?');
    expect(r.reply.text).toBe('Unworn items can be exchanged within 7 days with the bill. Sale items cannot be returned.');
    expect(r.sources[0]).toMatchObject({ title: 'Returns and exchanges', source: 'policy' });
  });

  it('says honestly when it has no guidance', async () => {
    const t = makeTestApp();
    const r = await ask(t, 'What is the GST rate on gold?');
    expect(r.reply.text).toMatch(/^I do not have guidance on that yet/);
    expect(r.sources).toEqual([]);
  });

  it('a fresh shop: SAM points to setup instead of inventing data', async () => {
    const t = makeTestApp({ empty: true });
    const r = await ask(t, 'How many shirts are available?');
    expect(r.reply.text).toMatch(/^This shop has not been set up yet/);
    expect(r.action).toMatchObject({ to: '/setup' });
  });
});

describe('SAM inventory changes need the owner and an explicit confirmation', () => {
  it('"Add 20 blue shirts at ₹450 each" asks which size when several exist', async () => {
    const t = makeTestApp();
    const owner = await loginAs(t.agent, '2468');
    const r = await ask(t, 'Add 20 blue shirts at ₹450 each.', owner);
    expect(r.proposal).toBeNull();
    expect(r.reply.text).toBe('Which size? We have Blue Cotton Shirt in S, M, L, XL. (Say “cancel” to stop.)');
    // The answer continues the same request and reads everything back.
    const next = await ask(t, 'M', owner);
    expect(next.proposal).toMatchObject({ kind: 'add_stock', summary: 'Add 20 × Blue Cotton Shirt (size M) and change the price to ₹450 each' });
  });

  it('asks one question at a time for a new product, then proposes it', async () => {
    const t = makeTestApp();
    const owner = await loginAs(t.agent, '2468');
    const before = t.db.prepare('SELECT COUNT(*) AS n FROM products').get();
    expect((await ask(t, 'Add 10 green jackets', owner)).reply.text).toBe('There is no matching product yet, so this will be a new product. What size is it? (Say “cancel” to stop.)');
    expect((await ask(t, 'L', owner)).reply.text).toBe('What is the price of one green jacket, size L, in rupees? (Say “cancel” to stop.)');
    const r = await ask(t, '2,499 rupees', owner);
    expect(r.proposal).toMatchObject({ kind: 'create_product', summary: 'Create Green Jacket (size L) at ₹2,499 each with 10 in stock' });
    expect(r.proposal!.details).toEqual(expect.arrayContaining([['Price', '₹2,499 each'], ['Opening stock', '10']]));
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM products').get()).toEqual(before); // nothing yet
  });

  it('"cancel" stops a half-finished request; an unrelated question starts fresh', async () => {
    const t = makeTestApp();
    const owner = await loginAs(t.agent, '2468');
    await ask(t, 'Add 10 green jackets', owner);
    expect((await ask(t, 'cancel', owner)).reply.text).toBe('Okay, I have stopped. Nothing was changed.');
    expect((await ask(t, 'L', owner)).proposal).toBeNull(); // no draft left
    await ask(t, 'Add 10 green jackets', owner);
    const other = await ask(t, 'How many shirts are available?', owner);
    expect(other.reply.text).toMatch(/^There are \d+ shirts in stock/);
    // Another person's answer never completes someone else's request.
    expect((await ask(t, 'L', {})).proposal).toBeNull();
  });

  it('reads back, waits, and applies only after Confirm — at the confirmed values', async () => {
    const t = makeTestApp();
    const owner = await loginAs(t.agent, '2468');
    const before = stockOf(t.db, 'SHIR-BLU-M');
    const r = await ask(t, 'Add 20 blue shirts size M at ₹450 each', owner);
    expect(r.proposal).toMatchObject({ kind: 'add_stock', summary: 'Add 20 × Blue Cotton Shirt (size M) and change the price to ₹450 each' });
    expect(r.proposal!.details).toEqual(expect.arrayContaining([['Stock', `${before} → ${before + 20}`], ['Price', '₹800 → ₹450 each']]));
    expect(r.reply.text).toMatch(/Nothing has changed yet\. Press Confirm to save it, or Cancel\.$/);
    expect(stockOf(t.db, 'SHIR-BLU-M')).toBe(before); // nothing applied yet

    const done = await t.agent.post(`/api/sam/proposals/${r.proposal!.id}/confirm`).set(owner).expect(200);
    expect(done.body).toMatchObject({ status: 'confirmed', product: { sku: 'SHIR-BLU-M', stock: before + 20, pricePaise: 45000 } });
    expect(stockOf(t.db, 'SHIR-BLU-M')).toBe(before + 20);
    await t.agent.post(`/api/sam/proposals/${r.proposal!.id}/confirm`).set(owner).expect(409); // single use
    const audit = t.db.prepare("SELECT action FROM audit_logs WHERE action LIKE 'sam.%' OR action = 'product.updated' ORDER BY id").all() as { action: string }[];
    expect(audit.map((a) => a.action)).toEqual(['sam.proposal_created', 'product.updated', 'sam.proposal_confirmed']);
  });

  it('cancel changes nothing; visitors and shopkeepers cannot propose or confirm', async () => {
    const t = makeTestApp({ empty: true });
    const { owner } = await completeSetup(t.agent);
    const r = await ask(t, 'Add 3 blue shirts size L', owner);
    const before = stockOf(t.db, 'SHIR-BLU-L');
    const ravi = await loginAs(t.agent, '7272');
    await t.agent.post(`/api/sam/proposals/${r.proposal!.id}/confirm`).set(ravi).expect(403);
    await t.agent.post(`/api/sam/proposals/${r.proposal!.id}/confirm`).expect(401);
    expect((await ask(t, 'Add 3 blue shirts size L', ravi)).reply.text).toBe('Only the owner can change inventory. Please ask the owner to do this.');
    expect((await t.agent.post(`/api/sam/proposals/${r.proposal!.id}/cancel`).set(owner).expect(200)).body.status).toBe('cancelled');
    expect(stockOf(t.db, 'SHIR-BLU-L')).toBe(before);
  });

  it('a new product needs colour, size and price before SAM proposes it', async () => {
    const t = makeTestApp();
    const owner = await loginAs(t.agent, '2468');
    const r = await ask(t, 'Add 10 green jackets size L at ₹2,499 each', owner);
    expect(r.proposal).toMatchObject({ kind: 'create_product', summary: 'Create Green Jacket (size L) at ₹2,499 each with 10 in stock' });
    await t.agent.post(`/api/sam/proposals/${r.proposal!.id}/confirm`).set(owner).expect(200);
    expect(stockOf(t.db, 'JACK-GRE-L')).toBe(10);
  });

  it('proposals expire', async () => {
    const t = makeTestApp();
    const owner = await loginAs(t.agent, '2468');
    const r = await ask(t, 'Add 2 black jeans size L', owner);
    expect(r.reply.text).toMatch(/^What is the price of one black jeans, size L/); // no black jeans in the fixture
    await ask(t, 'cancel', owner);
    const p = await ask(t, 'Add 2 blue jeans size L', owner);
    t.db.prepare("UPDATE sam_proposals SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(p.proposal!.id);
    expect((await t.agent.post(`/api/sam/proposals/${p.proposal!.id}/confirm`).set(owner).expect(409)).body.error.message).toMatch(/expired/);
  });

  it('speech corrections apply to SAM too', async () => {
    const t = makeTestApp();
    const r = await ask(t, 'How many genes are available?', {}, { inputMode: 'voice' });
    expect(r.corrections).toEqual([{ from: 'genes', to: 'jeans' }]);
    expect(r.reply.text).toMatch(/^There are 9 jeans in stock/);
  });
});

describe('knowledge retrieval (SQLite FTS5)', () => {
  it('ranks the right guide and includes shop details', () => {
    const t = makeTestApp();
    expect(searchKnowledge(t.db, 'how do I approve a discount')[0]!.id).toBe('guide:approve-discount');
    expect(searchKnowledge(t.db, 'add a new product to inventory')[0]!.id).toBe('guide:add-product');
    expect(searchKnowledge(t.db, 'Sharma Cloth House discount')[0]).toMatchObject({ id: 'business:store', source: 'business' });
    expect(searchKnowledge(t.db, '"; DROP TABLE products; --')).toEqual(expect.any(Array)); // safe query building
    expect(searchKnowledge(t.db, 'a the of')).toEqual([]);
  });

  it('follows owner edits and deletions', async () => {
    const t = makeTestApp();
    const owner = await loginAs(t.agent, '2468');
    const doc = await t.agent.post('/api/knowledge').set(owner).send({ kind: 'faq', title: 'Alterations', body: 'We offer free alterations on trousers within two days.' }).expect(201);
    expect((await t.agent.get('/api/knowledge/search?q=alterations').expect(200)).body.results[0]).toMatchObject({ title: 'Alterations', source: 'faq' });
    await t.agent.delete(`/api/knowledge/${doc.body.doc.id}`).set(owner).expect(200);
    expect((await t.agent.get('/api/knowledge/search?q=alterations').expect(200)).body.results).toEqual([]);
  });
});

/** Mocked network for the reasoning providers. */
function mockFetch(handlers: { gemini?: () => Response | Promise<Response>; groq?: () => Response | Promise<Response> }) {
  const calls: { url: string; body: unknown; headers: Record<string, string> }[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(init!.body as string), headers: init!.headers as Record<string, string> });
    const h = String(url).includes('gemini') ? handlers.gemini : handlers.groq;
    if (!h) throw new Error('unexpected call');
    return h();
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const command = (o: Record<string, unknown>) => ({ tool: 'unknown', destination: null, category: null, colour: null, size: null, quantity: null, unitPriceRupees: null, period: null, question: null, reply: null, sourceIds: [], ...o });
const geminiOk = (o: Record<string, unknown>) => json({ candidates: [{ content: { parts: [{ text: JSON.stringify(command(o)) }] }, finishReason: 'STOP' }] });
const groqOk = (o: Record<string, unknown>) => json({ choices: [{ message: { content: JSON.stringify(command(o)) } }] });

function withModels(handlers: Parameters<typeof mockFetch>[0], groqModel = 'llama-3.3-70b-versatile') {
  const { fetchImpl, calls } = mockFetch(handlers);
  const gemini = new GeminiProvider({ apiKey: 'g-key', model: 'gemini-3.8-flash', baseUrl: 'http://gemini.test', timeoutMs: 500, fetchImpl });
  const groq = new GroqProvider({ apiKey: 'q-key', model: groqModel, baseUrl: 'http://groq.test', timeoutMs: 500, fetchImpl });
  return { t: makeTestApp({ reasoning: { gemini, groq } }), calls };
}

describe('reasoning providers: Gemini → Groq → deterministic', () => {
  it('uses Gemini with the documented request shape, and keys stay server-side', async () => {
    const { t, calls } = withModels({ gemini: () => geminiOk({ tool: 'navigate', destination: 'orders' }) });
    const r = await ask(t, 'I would like to look at the orders screen');
    expect(r.reasoning).toEqual({ provider: 'gemini', model: 'gemini-3.8-flash', fallbackReason: null });
    expect(r.action).toMatchObject({ to: '/owner?tab=orders' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://gemini.test/v1beta/models/gemini-3.8-flash:generateContent');
    expect(calls[0]!.headers['x-goog-api-key']).toBe('g-key');
    expect(calls[0]!.body).toMatchObject({ generationConfig: { responseMimeType: 'application/json', responseJsonSchema: { type: 'object' } }, systemInstruction: { parts: [expect.any(Object)] } });
    const sent = JSON.stringify(calls[0]!.body);
    expect(sent).not.toMatch(/pricePaise|price_paise|80000|stock":/); // no prices or stock sent to the model
    expect(JSON.stringify(r)).not.toMatch(/g-key/);
    expect(JSON.stringify((await t.agent.get('/api/health').expect(200)).body)).not.toMatch(/g-key|q-key/);
  });

  it.each([429, 503])('Gemini %i → falls back to Groq', async (status) => {
    const { t, calls } = withModels({ gemini: () => json({ error: { message: 'busy' } }, status), groq: () => groqOk({ tool: 'low_stock' }) });
    const r = await ask(t, 'what is short?');
    expect(r.reasoning).toEqual({ provider: 'groq', model: 'llama-3.3-70b-versatile', fallbackReason: null });
    expect(calls.map((c) => c.url)).toEqual(['http://gemini.test/v1beta/models/gemini-3.8-flash:generateContent', 'http://groq.test/chat/completions']);
    expect(calls[1]!.headers.authorization).toBe('Bearer q-key');
    expect(calls[1]!.body).toMatchObject({ model: 'llama-3.3-70b-versatile', response_format: { type: 'json_object' } });
    expect(r.reply.text).toMatch(/only visible to shop staff/); // the model chose a tool; permissions still apply
  });

  it('Gemini timeout or network failure → Groq', async () => {
    const { t } = withModels({ gemini: () => { throw new TypeError('fetch failed'); }, groq: () => groqOk({ tool: 'start_tour' }) });
    expect((await ask(t, 'show me around')).reasoning.provider).toBe('groq');
  });

  it('Groq strict structured output on gpt-oss models', async () => {
    const { t, calls } = withModels({ gemini: () => json({}, 500), groq: () => groqOk({ tool: 'start_tour' }) }, 'openai/gpt-oss-20b');
    await ask(t, 'tour please');
    expect(calls[1]!.body).toMatchObject({ response_format: { type: 'json_schema', json_schema: { name: 'sam_command', strict: true } } });
  });

  it.each([
    [400, 'malformed request'],
    [403, 'rejected key'],
    [402, 'billing'],
  ])('Gemini %i (%s) is not retried on Groq: deterministic fallback with the reason', async (status) => {
    const { t, calls } = withModels({ gemini: () => json({ error: { message: 'API key not valid' } }, status), groq: () => groqOk({ tool: 'start_tour' }) });
    const r = await ask(t, 'Take me to inventory');
    expect(calls).toHaveLength(1);
    expect(r.reasoning.provider).toBe('deterministic');
    expect(r.reasoning.fallbackReason).toBe(`gemini HTTP ${status}: API key not valid`);
    expect(r.action).toMatchObject({ to: '/owner?tab=inventory' }); // deterministic still works
    const status2 = (await t.agent.get('/api/health').expect(200)).body.reasoning.gemini.lastCall;
    expect(status2).toMatchObject({ ok: false, error: `HTTP ${status}: API key not valid` });
  });

  it('both providers down → deterministic', async () => {
    const { t, calls } = withModels({ gemini: () => json({}, 503), groq: () => json({}, 503) });
    const r = await ask(t, 'How many shirts are available?');
    expect(calls).toHaveLength(2);
    expect(r.reasoning).toMatchObject({ provider: 'deterministic', fallbackReason: 'groq HTTP 503: HTTP 503' });
    expect(r.reply.text).toMatch(/^There are \d+ shirts in stock/);
  });

  it('invalid model output (unknown tool, invented destination, uncited source) is rejected, not trusted', async () => {
    for (const bad of [{ tool: 'delete_everything' }, { tool: 'navigate', destination: 'admin-backdoor' }, { tool: 'help', reply: 'Returns are free forever.', sourceIds: ['doc:999'] }, { tool: 'propose_add_stock', quantity: -5 }]) {
      const { t } = withModels({ gemini: () => geminiOk(bad), groq: () => groqOk({ tool: 'start_tour' }) });
      const r = await ask(t, 'Explain how to approve a discount');
      expect(r.reasoning.provider, JSON.stringify(bad)).toBe('deterministic');
      expect(r.reasoning.fallbackReason).toBe('gemini output failed validation');
      expect(r.reply.text).not.toMatch(/free forever/);
    }
  });

  it('a model cannot make changes: its proposal still needs the owner, and a visitor gets nothing', async () => {
    const { t } = withModels({ gemini: () => geminiOk({ tool: 'propose_add_stock', category: 'shirt', colour: 'blue', size: 'M', quantity: 500, unitPriceRupees: 1 }) });
    const before = stockOf(t.db, 'SHIR-BLU-M');
    const r = await ask(t, 'please do it');
    expect(r.proposal).toBeNull();
    expect(stockOf(t.db, 'SHIR-BLU-M')).toBe(before);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM sam_proposals').get()).toEqual({ n: 0 });
  });

  it('a model help answer is used only with real cited sources', async () => {
    const { t } = withModels({ gemini: () => geminiOk({ tool: 'help', reply: 'Open the Shopkeeper screen and press Approve.', sourceIds: ['guide:approve-discount'] }) });
    const r = await ask(t, 'Explain how to approve a discount');
    expect(r.reply.text).toBe('Open the Shopkeeper screen and press Approve.');
    expect(r.sources).toEqual([{ id: 'guide:approve-discount', title: 'How to approve a discount', source: 'guide' }]);
  });

  it('the owner can switch SAM to deterministic mode: no model calls at all', async () => {
    const { t, calls } = withModels({ gemini: () => geminiOk({ tool: 'start_tour' }) });
    const owner = await loginAs(t.agent, '2468');
    await t.agent.patch('/api/store').set(owner).send({ samReasoning: 'deterministic' }).expect(200);
    const r = await ask(t, 'Take me to inventory');
    expect(calls).toHaveLength(0);
    expect(r.reasoning.fallbackReason).toBe('The owner set SAM to deterministic mode');
  });

  it('without keys nothing is called and status says so', async () => {
    const t = makeTestApp();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await ask(t, 'Take me to inventory');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    expect((await t.agent.get('/api/sam/status').expect(200)).body.reasoning).toMatchObject({ available: false, gemini: { configured: false, lastCall: null }, groq: { configured: false, model: null } });
  });
});

describe('SAM voice access on public pages', () => {
  it('a visitor token allows speech endpoints only, and Sarvam absence is reported honestly', async () => {
    const t = makeTestApp();
    await t.agent.post('/api/voice/speak').send({ text: 'hello', language: 'en-IN' }).expect(401);
    const { token } = (await t.agent.post('/api/sam/session').expect(201)).body;
    const speak = await t.agent.post('/api/voice/speak').set('x-sam-guest', token).send({ text: 'hello', language: 'en-IN' }).expect(503);
    expect(speak.body.error.code).toBe('PROVIDER_NOT_CONFIGURED');
    await t.agent.get('/api/orders').set('x-sam-guest', token).expect(401);
    await t.agent.post('/api/voice/translate').set('x-sam-guest', token).send({ text: 'hi', source: 'en-IN', target: 'hi-IN' }).expect(401);
    const health = (await t.agent.get('/api/health').expect(200)).body;
    expect(health.voice.sarvamLastCalls).toEqual({ speechToText: null, translation: null, textToSpeech: null });
  });

  it('non-English requests are translated with the real provider only', async () => {
    const t = makeTestApp();
    const r = await ask(t, 'मुझे इन्वेंटरी दिखाओ', {}, { language: 'hi-IN' });
    expect(r.understood).toBeNull();
    expect(r.reply.text).toMatch(/only understand Hindi when the Sarvam translation service is configured/);
    expect(r.reply.note).toMatch(/Shown in English/);
  });
});

void productId;
