import type { Db } from '../db/connection';
import type { LanguageCode, Product } from '../../../shared/types';
import { formatPaise } from '../../../shared/money';
import { listProducts, localisedName } from '../services/inventory';
import { fillTemplate, VOCAB, type TemplateKey } from './templates';

/**
 * Deterministic, explainable product recommender. It reads the products table
 * and nothing else: no LLM, no network, no invented products, prices or sizes.
 * Every point in a score maps to a named criterion with a human-readable reason.
 */

export const USE_CASES = ['formal', 'casual', 'wedding', 'festive', 'winter'] as const;
export type UseCase = (typeof USE_CASES)[number];
export const isUseCase = (v: unknown): v is UseCase => (USE_CASES as readonly string[]).includes(v as string);

export interface Preferences {
  category?: string;
  maxPricePaise?: number;
  colour?: string;
  size?: string;
  use?: UseCase;
}

export type Criterion = 'category' | 'budget' | 'colour' | 'size' | 'stock' | 'use';

export interface Reason {
  criterion: Criterion;
  key: TemplateKey;
  points: number;
  max: number;
  params: { category?: string; colour?: string; wanted?: string; use?: string; size?: string; sizes?: string[]; price?: number; budget?: number; n?: number };
}

export interface Recommendation {
  category: string;
  colour: string;
  /** Product name of the style (e.g. "Black Leather Jacket"). */
  name: string;
  /** Variants that are active, in stock and (when a budget is set) within it. */
  variants: Product[];
  fromPricePaise: number;
  toPricePaise: number;
  sizesInStock: string[];
  stock: number;
  /** 0–100, normalised over the criteria the customer actually specified. */
  score: number;
  reasons: Reason[];
  /** English explanation, generated from `reasons`. */
  explanation: string;
}

export type NoMatchReason = 'category_out_of_stock' | 'over_budget' | 'no_use_match' | 'nothing_in_stock';

export interface RecommendationResult {
  recommendations: Recommendation[];
  /** How many styles matched all hard requirements (before the limit). */
  totalMatches: number;
  /** Only set when `recommendations` is empty. */
  noMatch?: { reason: NoMatchReason; category?: string; cheapestPaise?: number; budgetPaise?: number; use?: UseCase };
  /** Real in-stock products to suggest when nothing fits. Each carries its own explanation. */
  alternatives: Recommendation[];
}

/** Points per criterion. Only criteria the customer specified (plus stock) count toward the total. */
export const WEIGHTS: Record<Criterion, number> = { category: 30, budget: 20, colour: 15, size: 15, stock: 10, use: 10 };

const USE_BY_CATEGORY: Record<string, UseCase[]> = {
  shirt: ['formal', 'casual'],
  trousers: ['formal', 'casual'],
  jeans: ['casual'],
  kurta: ['festive', 'wedding', 'casual'],
  kurti: ['casual', 'festive'],
  saree: ['wedding', 'festive'],
  't-shirt': ['casual'],
  jacket: ['winter', 'casual'],
};

/** Intended uses derived from the category and product name. No separate tag data is stored. */
export function usesFor(p: Pick<Product, 'category' | 'name'>): UseCase[] {
  const uses = new Set(USE_BY_CATEGORY[p.category] ?? []);
  const name = p.name.toLowerCase();
  if (/\bformal\b/.test(name)) { uses.delete('casual'); uses.add('formal'); }
  if (/\bsilk\b/.test(name)) { uses.add('wedding'); uses.add('festive'); }
  return [...uses];
}

interface Style { category: string; colour: string; name: string; variants: Product[] }

function groupStyles(products: Product[]): Style[] {
  const map = new Map<string, Style>();
  for (const p of products) {
    const key = `${p.category}|${p.colour}`;
    if (!map.has(key)) map.set(key, { category: p.category, colour: p.colour, name: p.name, variants: [] });
    map.get(key)!.variants.push(p);
  }
  return [...map.values()];
}

const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'Free Size'];
const sizeRank = (s: string) => { const i = SIZE_ORDER.indexOf(s); return i === -1 ? 99 : i; };

function stockPoints(units: number): number {
  const full = WEIGHTS.stock;
  if (units >= 10) return full;
  if (units >= 5) return Math.round(full * 0.8);
  if (units >= 2) return Math.round(full * 0.5);
  return Math.round(full * 0.2);
}

function scoreStyle(style: Style, prefs: Preferences): Recommendation {
  const variants = [...style.variants].sort((a, b) => sizeRank(a.size) - sizeRank(b.size));
  const prices = variants.map((v) => v.pricePaise);
  const from = Math.min(...prices);
  const to = Math.max(...prices);
  const sizes = variants.map((v) => v.size);
  const units = variants.reduce((n, v) => n + v.stock, 0);
  const reasons: Reason[] = [];
  const add = (criterion: Criterion, key: TemplateKey, points: number, params: Reason['params']) =>
    reasons.push({ criterion, key, points, max: WEIGHTS[criterion], params });

  if (prefs.category) add('category', 'why_category', WEIGHTS.category, { category: style.category });
  if (prefs.maxPricePaise !== undefined) {
    if (from <= prefs.maxPricePaise) add('budget', 'why_budget', WEIGHTS.budget, { price: from, budget: prefs.maxPricePaise });
    else add('budget', 'why_budget_over', 0, { price: from, budget: prefs.maxPricePaise });
  }
  if (prefs.colour) {
    if (style.colour === prefs.colour) add('colour', 'why_colour', WEIGHTS.colour, { colour: style.colour });
    else add('colour', 'why_colour_other', 0, { colour: style.colour, wanted: prefs.colour });
  }
  if (prefs.size) {
    if (sizes.includes(prefs.size)) add('size', 'why_size', WEIGHTS.size, { size: prefs.size });
    else add('size', 'why_size_other', 0, { size: prefs.size, sizes });
  }
  if (prefs.use) {
    const uses = usesFor({ category: style.category, name: style.name });
    if (uses.includes(prefs.use)) add('use', 'why_use', WEIGHTS.use, { use: prefs.use });
    else add('use', 'why_use_other', 0, { use: prefs.use });
  }
  add('stock', 'why_stock', stockPoints(units), { n: units });

  const earned = reasons.reduce((n, r) => n + r.points, 0);
  const possible = reasons.reduce((n, r) => n + r.max, 0);
  const rec: Recommendation = {
    category: style.category, colour: style.colour, name: style.name, variants,
    fromPricePaise: from, toPricePaise: to, sizesInStock: sizes, stock: units,
    score: Math.round((100 * earned) / possible), reasons, explanation: '',
  };
  rec.explanation = explain(rec, 'en-IN');
  return rec;
}

const byScore = (a: Recommendation, b: Recommendation) =>
  b.score - a.score || a.fromPricePaise - b.fromPricePaise || a.name.localeCompare(b.name);

const word = (map: Partial<Record<LanguageCode, string>> | undefined, lang: LanguageCode, fallback: string) => map?.[lang] ?? map?.['en-IN'] ?? fallback;

/** One reason as a sentence fragment in `lang`, from the hand-written templates. */
export function renderReason(r: Reason, lang: LanguageCode): string {
  const p = r.params;
  return fillTemplate(r.key, lang, {
    category: p.category ? word(VOCAB.category[p.category], lang, p.category) : '',
    colour: p.colour ? word(VOCAB.colour[p.colour], lang, p.colour) : '',
    wanted: p.wanted ? word(VOCAB.colour[p.wanted], lang, p.wanted) : '',
    use: p.use ? word(VOCAB.use[p.use], lang, p.use) : '',
    size: p.size ?? '',
    sizes: (p.sizes ?? []).join(', '),
    price: p.price !== undefined ? formatPaise(p.price) : '',
    budget: p.budget !== undefined ? formatPaise(p.budget) : '',
    n: p.n ?? 0,
  });
}

export function explain(rec: Recommendation, lang: LanguageCode): string {
  return rec.reasons.map((r) => renderReason(r, lang)).join(', ');
}

export function recommendationName(rec: Recommendation, lang: LanguageCode): string {
  return localisedName(rec.variants[0]!, lang);
}

export function priceRange(rec: Recommendation): string {
  return rec.fromPricePaise === rec.toPricePaise ? formatPaise(rec.fromPricePaise) : `${formatPaise(rec.fromPricePaise)}–${formatPaise(rec.toPricePaise)}`;
}

/**
 * Ranks real products against the customer's preferences.
 *
 * Hard requirements (a style is not recommended without them): active and in
 * stock, the requested category, and the budget (inclusive, per variant). Colour,
 * size and use are preferences: they change the score and the explanation, and
 * the explanation says plainly when one is not met.
 */
export function recommend(db: Db, prefs: Preferences, opts: { limit?: number; alternativeLimit?: number } = {}): RecommendationResult {
  const limit = opts.limit ?? 3;
  const altLimit = opts.alternativeLimit ?? 3;
  const inStock = listProducts(db).filter((p) => p.active && p.stock > 0);
  const inCategory = prefs.category ? inStock.filter((p) => p.category === prefs.category) : inStock;
  const budget = prefs.maxPricePaise;
  const affordable = (list: Product[]) => (budget === undefined ? list : list.filter((p) => p.pricePaise <= budget));

  let matches = groupStyles(affordable(inCategory)).map((s) => scoreStyle(s, prefs));
  // With no category given, "for a wedding" must only return products suited to a wedding.
  if (prefs.use && !prefs.category) matches = matches.filter((r) => usesFor({ category: r.category, name: r.name }).includes(prefs.use!));
  matches.sort(byScore);
  if (matches.length > 0) return { recommendations: matches.slice(0, limit), totalMatches: matches.length, alternatives: [] };

  // Nothing fits: say why, and offer real alternatives that relax exactly one thing.
  const { category: _dropCategory, ...withoutCategory } = prefs;
  const elsewhere = (p: Preferences) => {
    const scored = groupStyles(affordable(inStock.filter((x) => x.category !== prefs.category))).map((s) => scoreStyle(s, p));
    const suited = scored.filter((r) => !p.use || usesFor({ category: r.category, name: r.name }).includes(p.use));
    // Prefer alternatives that suit the occasion; otherwise show real in-stock items and let the explanation say they do not.
    return (suited.length > 0 ? suited : scored).sort(byScore);
  };

  if (inStock.length === 0) return { recommendations: [], totalMatches: 0, noMatch: { reason: 'nothing_in_stock' }, alternatives: [] };

  if (prefs.category && inCategory.length === 0) {
    return { recommendations: [], totalMatches: 0, noMatch: { reason: 'category_out_of_stock', category: prefs.category, budgetPaise: budget }, alternatives: elsewhere(withoutCategory).slice(0, altLimit) };
  }
  if (budget !== undefined && inCategory.length > 0 && affordable(inCategory).length === 0) {
    const cheapest = Math.min(...inCategory.map((p) => p.pricePaise));
    const sameCategory = groupStyles(inCategory).map((s) => scoreStyle(s, prefs)).sort((a, b) => a.fromPricePaise - b.fromPricePaise || byScore(a, b)).slice(0, 2);
    const others = elsewhere(withoutCategory).slice(0, Math.max(0, altLimit - sameCategory.length));
    return { recommendations: [], totalMatches: 0, noMatch: { reason: 'over_budget', category: prefs.category, cheapestPaise: cheapest, budgetPaise: budget }, alternatives: [...sameCategory, ...others] };
  }
  // Only the use requirement removed everything.
  const { use: _dropUse, ...withoutUse } = prefs;
  const closest = groupStyles(affordable(inStock)).map((s) => scoreStyle(s, withoutUse)).sort(byScore).slice(0, altLimit);
  return { recommendations: [], totalMatches: 0, noMatch: { reason: 'no_use_match', use: prefs.use, budgetPaise: budget }, alternatives: closest };
}
