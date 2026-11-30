import { beforeEach, describe, expect, it } from 'vitest';
import { type Db } from '../src/db/connection';
import { openTestDatabase } from './fixtures/demoStore';
import { normaliseTranscript } from '../src/conversation/normalize';
import { catalogueKeyterms, catalogueVocabulary, type CatalogueVocabulary } from '../src/conversation/vocabulary';
import { parseUtterance } from '../src/conversation/intent';
import { SARVAM_KEYTERM_MAX_CHARS, SARVAM_KEYTERM_MAX_COUNT } from '../src/voice/sarvamProvider';

let db: Db;
let vocab: CatalogueVocabulary;
beforeEach(() => { db = openTestDatabase(); vocab = catalogueVocabulary(db); });
const norm = (t: string) => normaliseTranscript(t, vocab);

describe('transcript normalisation: reported mishearings', () => {
  it('"laser jacket" → "leather jacket"', () => {
    const r = norm('Do you have a laser jacket under 2000?');
    expect(r.text).toBe('Do you have a leather jacket under 2000?');
    expect(r.corrections).toEqual([expect.objectContaining({ from: 'laser jacket', to: 'leather jacket', kind: 'material', confidence: 'high' })]);
    expect(r.ambiguous).toEqual([]);
    expect(parseUtterance(r.text)).toMatchObject({ category: 'jacket', maxBudgetPaise: 200_000 });
  });

  it('"good genes" → "good jeans"', () => {
    const r = norm('Show me some good genes');
    expect(r.text).toBe('Show me some good jeans');
    expect(parseUtterance(r.text).category).toBe('jeans');
  });

  it('"Excel size" → "XL size", and "size excel" → "size XL"', () => {
    expect(norm('Do you have it in Excel size?').text).toBe('Do you have it in XL size?');
    expect(norm('I need size excel').text).toBe('I need size XL');
    expect(parseUtterance(norm('Is Excel size available?').text).size).toBe('XL');
  });

  it('leaves correct transcripts untouched', () => {
    for (const t of ['I want to buy a leather jacket', 'Show me good jeans', 'Do you have XL size?', 'How much is the blue shirt in size L?', 'Thank you']) {
      const r = norm(t);
      expect(r.text).toBe(t);
      expect(r.corrections).toEqual([]);
      expect(r.ambiguous).toEqual([]);
    }
  });
});

describe('transcript normalisation: no silent guessing', () => {
  it('bare "excel" (no size context) is ambiguous, not applied', () => {
    const r = norm('I want an excel');
    expect(r.text).toBe('I want an excel');
    expect(r.ambiguous).toEqual([expect.objectContaining({ from: 'excel', candidates: ['XL'], kind: 'size' })]);
  });

  it('"two excel" could be a quantity or a size: both readings offered, nothing applied', () => {
    const r = norm('I want two excel shirts');
    expect(r.text).toBe('I want two excel shirts');
    expect(r.ambiguous[0]).toMatchObject({ candidates: ['XXL', '2 XL'] });
  });

  it('a word equally close to two products is ambiguous ("kurt" → kurta or kurti)', () => {
    const r = norm('Show me a kurt');
    expect(r.text).toBe('Show me a kurt');
    expect(r.ambiguous[0]!.candidates.sort()).toEqual(['kurta', 'kurti']);
  });

  it('corrects clear one-letter slips against catalogue words', () => {
    expect(norm('Do you have a black jaket').text).toBe('Do you have a black jacket');
    expect(norm('show me trousars').text).toBe('show me trousers');
  });

  it('never changes numbers, quantities or prices', () => {
    const r = norm('I want 2 laser jackets under 1999 rupees, 10 percent off');
    expect(r.text).toBe('I want 2 leather jackets under 1999 rupees, 10 percent off');
    expect(r.text.match(/\d+/g)).toEqual(['2', '1999', '10']);
  });

  it('does not "correct" ordinary words that are near catalogue words', () => {
    for (const t of ['I will come back later', 'Is it a short kurta?', 'That looks great', 'Please give me the bill']) {
      expect(norm(t).text).toBe(t);
      expect(norm(t).corrections).toEqual([]);
    }
  });

  it('aliases only fire when the catalogue sells the target', () => {
    db.prepare("UPDATE products SET active = 0 WHERE category = 'jeans'").run();
    const noJeans = catalogueVocabulary(db);
    expect(normaliseTranscript('good genes', noJeans).text).toBe('good genes');
  });
});

describe('catalogue keyterms for Sarvam', () => {
  it('come from the live catalogue, include the problem words, and respect the documented limits', () => {
    const terms = catalogueKeyterms(db, 'ta-IN');
    expect(terms.length).toBeLessThanOrEqual(SARVAM_KEYTERM_MAX_COUNT);
    expect(terms.every((t) => t.length > 0 && t.length <= SARVAM_KEYTERM_MAX_CHARS)).toBe(true);
    expect(terms).toEqual(expect.arrayContaining(['jacket', 'jeans', 'leather', 'XL', 'XL size']));
    expect(new Set(terms.map((t) => t.toLowerCase())).size).toBe(terms.length);
    expect(terms).not.toContain('S'); // single letters would bias ordinary words
  });

  it('exclude inactive products and follow catalogue changes', () => {
    db.prepare("UPDATE products SET active = 0 WHERE category = 'jacket'").run();
    const terms = catalogueKeyterms(db, 'en-IN');
    expect(terms).not.toContain('leather');
    expect(terms).not.toContain('Black Leather Jacket');
  });
});
