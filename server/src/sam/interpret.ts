import { z } from 'zod';
import type { SamDestination } from '../../../shared/types';
import { parseUtterance, type CatalogueTerms } from '../conversation/intent';

/**
 * SAM's command vocabulary. A command only *describes* what the user asked for;
 * samService executes it with permission checks and real database queries.
 * Both the deterministic interpreter and external models produce this shape.
 */
export const SAM_TOOLS = ['navigate', 'stock_query', 'list_orders', 'low_stock', 'pending_approvals', 'help', 'propose_add_stock', 'start_tour', 'unknown'] as const;
export type SamTool = (typeof SAM_TOOLS)[number];

export const DESTINATIONS: Record<SamDestination, { path: string; label: string; needs?: 'staff' | 'owner' }> = {
  home: { path: '/', label: 'Home' },
  modes: { path: '/modes', label: 'Choose a mode' },
  about: { path: '/about', label: 'About Samvok' },
  setup: { path: '/setup', label: 'Shop setup' },
  customer: { path: '/customer', label: 'Customer mode' },
  shop: { path: '/shop', label: 'Shopkeeper mode', needs: 'staff' },
  'owner.overview': { path: '/owner', label: 'Owner dashboard', needs: 'owner' },
  inventory: { path: '/owner?tab=inventory', label: 'Inventory', needs: 'owner' },
  orders: { path: '/owner?tab=orders', label: 'Orders', needs: 'owner' },
  approvals: { path: '/owner?tab=approvals', label: 'Approvals', needs: 'owner' },
  employees: { path: '/owner?tab=employees', label: 'Employees', needs: 'owner' },
  settings: { path: '/owner?tab=settings', label: 'Business settings', needs: 'owner' },
  knowledge: { path: '/owner?tab=knowledge', label: 'Policies & FAQs', needs: 'owner' },
  ai: { path: '/owner?tab=ai', label: 'AI & voice', needs: 'owner' },
};
const DESTINATION_KEYS = Object.keys(DESTINATIONS) as SamDestination[];

export interface SamCommand {
  tool: SamTool;
  destination: SamDestination | null;
  category: string | null;
  colour: string | null;
  size: string | null;
  quantity: number | null;
  unitPricePaise: number | null;
  period: 'today' | 'recent' | null;
  question: string | null;
  /** Model-written help answer; used only when it cites retrieved sources. */
  reply: string | null;
  sourceIds: string[];
}

const empty = (tool: SamTool, extra: Partial<SamCommand> = {}): SamCommand => ({
  tool, destination: null, category: null, colour: null, size: null, quantity: null, unitPricePaise: null, period: null, question: null, reply: null, sourceIds: [], ...extra,
});

/** JSON Schema sent to Gemini/Groq. All fields required, nulls allowed (works for Groq strict mode). */
export const SAM_COMMAND_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['tool', 'destination', 'category', 'colour', 'size', 'quantity', 'unitPriceRupees', 'period', 'question', 'reply', 'sourceIds'],
  properties: {
    tool: { type: 'string', enum: [...SAM_TOOLS] },
    destination: { type: ['string', 'null'], description: `One of: ${DESTINATION_KEYS.join(', ')}` },
    category: { type: ['string', 'null'] },
    colour: { type: ['string', 'null'] },
    size: { type: ['string', 'null'] },
    quantity: { type: ['integer', 'null'] },
    unitPriceRupees: { type: ['number', 'null'] },
    period: { type: ['string', 'null'], enum: ['today', 'recent', null] },
    question: { type: ['string', 'null'] },
    reply: { type: ['string', 'null'] },
    sourceIds: { type: 'array', items: { type: 'string' } },
  },
};

const modelOutput = z.object({
  tool: z.enum(SAM_TOOLS),
  destination: z.string().nullable(),
  category: z.string().max(40).nullable(),
  colour: z.string().max(40).nullable(),
  size: z.string().max(20).nullable(),
  quantity: z.number().int().nullable(),
  unitPriceRupees: z.number().nullable(),
  period: z.enum(['today', 'recent']).nullable(),
  question: z.string().max(300).nullable(),
  reply: z.string().max(700).nullable(),
  sourceIds: z.array(z.string().max(40)).max(5),
});

/**
 * Strict validation of model output. Anything outside the allowed tools,
 * destinations, sizes or numeric ranges is rejected (→ deterministic fallback).
 */
export function validateModelCommand(raw: unknown, allowedSourceIds: string[]): SamCommand | null {
  const parsed = modelOutput.safeParse(raw);
  if (!parsed.success) return null;
  const o = parsed.data;
  if (o.destination !== null && !DESTINATION_KEYS.includes(o.destination as SamDestination)) return null;
  if (o.quantity !== null && (o.quantity < 1 || o.quantity > 10_000)) return null;
  if (o.unitPriceRupees !== null && !(o.unitPriceRupees > 0 && o.unitPriceRupees <= 1_000_000)) return null;
  if (o.sourceIds.some((id) => !allowedSourceIds.includes(id))) return null; // never cite unseen documents
  return {
    tool: o.tool,
    destination: o.destination as SamDestination | null,
    category: o.category?.trim().toLowerCase() || null,
    colour: o.colour?.trim().toLowerCase() || null,
    size: o.size?.trim().toUpperCase().replace(/^FREE ?SIZE$/, 'Free Size') || null,
    quantity: o.quantity,
    unitPricePaise: o.unitPriceRupees === null ? null : Math.round(o.unitPriceRupees * 100),
    period: o.period,
    question: o.question,
    reply: o.reply,
    sourceIds: o.sourceIds,
  };
}

const NAV_WORDS: [RegExp, SamDestination][] = [
  [/\b(inventory|stock (list|page|screen)|products?( page| list)?)\b/, 'inventory'],
  [/\b(approvals?|discount requests?)\b/, 'approvals'],
  [/\b(employees?|staff|team|workers?)\b/, 'employees'],
  [/\b(settings?|configuration|business details)\b/, 'settings'],
  [/\b(ai|reasoning|voice settings|providers?)\b/, 'ai'],
  [/\b(polic(y|ies)|faqs?|knowledge)\b/, 'knowledge'],
  [/\borders?\b/, 'orders'],
  [/\b(dashboard|overview|owner( mode| screen)?)\b/, 'owner.overview'],
  [/\b(customer( mode| screen)?)\b/, 'customer'],
  [/\b(shop(keeper)?( mode| screen)?|counter)\b/, 'shop'],
  [/\b(modes?|mode selection|choose a mode)\b/, 'modes'],
  [/\babout( samvok)?\b/, 'about'],
  [/\b(setup|set up|onboarding)\b/, 'setup'],
  [/\b(home|start page|landing( page)?|main page)\b/, 'home'],
];

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100 };

export function findPricePaise(t: string): number | null {
  const m = t.match(/(?:\bat|\bfor|@|\bprice(?: of)?|\bcosting)\s*(?:rs\.?|₹|inr|rupees?)?\s*(\d{1,7}(?:\.\d{1,2})?)/) ?? t.match(/(?:rs\.?|₹)\s*(\d{1,7}(?:\.\d{1,2})?)/) ?? t.match(/(\d{1,7}(?:\.\d{1,2})?)\s*(?:rupees?|rs)\b/);
  return m ? Math.round(Number.parseFloat(m[1]!) * 100) : null;
}

const ADD_VERB = String.raw`\b(?:add|restock|stock up|put in|we received|we got)`;
const QTY_WORDS = Object.keys(NUMBER_WORDS).join('|');

/** The quantity is the number right after the verb ("add 20 …"), never any other number (prices, PINs, sizes). */
function findQuantity(t: string): number | null {
  const m = t.match(new RegExp(`${ADD_VERB}\\s+(?:another\\s+|more\\s+)?(\\d{1,5}|${QTY_WORDS})\\b`));
  if (!m) return null;
  return /^\d+$/.test(m[1]!) ? Number.parseInt(m[1]!, 10) : NUMBER_WORDS[m[1]!]!;
}

/** Rule-based interpretation of English text. Always available; used when no model is configured or a model fails. */
export function interpretDeterministic(english: string, catalogue: CatalogueTerms): SamCommand {
  const t = ` ${english.toLowerCase().replace(/[’']/g, "'").replace(/₹/g, ' rs ').replace(/(\d),(?=\d)/g, '$1').replace(/\s+/g, ' ').trim()} `;
  const p = parseUtterance(english, catalogue);
  const product = { category: p.category ?? null, colour: p.colour ?? null, size: p.size ?? null };

  if (/\b(tour|show me around|what can you do|getting started|how do i use (this|samvok)|guide me)\b/.test(t)) return empty('start_tour');

  // "Add 20 blue shirts at ₹450 each", "restock 10 black jeans size L"
  if (new RegExp(ADD_VERB).test(t) && !/\b(how|help|explain|can i|should i)\b/.test(t)) {
    const unitPricePaise = findPricePaise(t);
    const quantity = findQuantity(t);
    if (quantity !== null || product.category) return empty('propose_add_stock', { ...product, quantity, unitPricePaise });
  }

  if (/\b(help me|how (do|can|should) i|how to|explain)\b.*\b(add|create|register)\b.*\b(products?|items?|stock)\b/.test(t)) {
    return empty('help', { destination: 'inventory', question: english });
  }

  if (/\b(orders?)\b.*\b(today|today's)\b|\btoday'?s orders\b|\bhow many orders\b|\bsales today\b/.test(t)) return empty('list_orders', { period: 'today' });
  if (/\b(recent|latest|last) orders\b/.test(t)) return empty('list_orders', { period: 'recent' });
  if (/\b(running low|low (on )?stock|out of stock|need(s)? (re)?stock(ing)?|almost (finished|over|sold out)|restock soon)\b/.test(t)) return empty('low_stock');
  if (/\b(pending|waiting)\b.*\b(approvals?|discounts?|requests?)\b|\bany discount requests\b/.test(t) && !/\b(how|explain)\b/.test(t)) return empty('pending_approvals');

  const navVerb = /\b(take me|go|open|navigate|bring me|switch|show me the|show the)\b/.test(t);
  if (navVerb) {
    const hit = NAV_WORDS.find(([re]) => re.test(t));
    if (hit) return empty('navigate', { destination: hit[1] });
  }

  if (/\b(how many|how much stock|do (we|you) have|have (we|you) got|got any|in stock|available|stock of|left)\b/.test(t) && (product.category || product.colour)) {
    return empty('stock_query', product);
  }

  if (/\b(how|explain|what|why|help|can i|policy|return|exchange|refund|timings?|hours|open|address|where|discount)\b/.test(t)) {
    return empty('help', { question: english });
  }
  return empty('unknown', { question: english });
}
