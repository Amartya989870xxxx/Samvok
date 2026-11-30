import type { Db } from '../db/connection';
import type {
  ConversationFocus, ConversationMessage, ConversationSnapshot, DiscountRequest, Intent, LanguageCode, MessageHandling, Order, Product, RenderedText,
} from '../../../shared/types';
import { formatBps, formatPaise } from '../../../shared/money';
import { AppError } from '../lib/errors';
import { listDiscountRequests, requestDiscount } from '../services/discounts';
import { getProductsByIds, listProducts, localisedName } from '../services/inventory';
import { quoteForSession } from '../services/orders';
import { addMessage, addToCart, assertActive, getSession, listMessages, updateSession } from '../services/sessions';
import { getStoreSettings } from '../services/store';
import type { VoiceService } from '../voice/voiceService';
import { parseUtterance, type ParsedUtterance } from './intent';
import {
  explain, isUseCase, priceRange, recommend, recommendationName, type Preferences, type Recommendation,
} from './recommender';
import { normaliseTranscript, type Correction, type NormalisedTranscript } from './normalize';
import { fillTemplate, hasTemplate, VOCAB, type TemplateKey } from './templates';
import { catalogueVocabulary } from './vocabulary';

type Vars = (lang: LanguageCode) => Record<string, string | number>;
interface ReplyPart { key: TemplateKey; vars: Vars }
interface Reply { intent: Intent; customer: ReplyPart; shopkeeper?: ReplyPart; productIds: number[]; /** Shown before the reply, e.g. how a transcript was corrected. */ note?: ReplyPart }

const noVars: Vars = () => ({});
const loc = (map: Partial<Record<LanguageCode, string>> | undefined, lang: LanguageCode, fallback: string) => map?.[lang] ?? map?.['en-IN'] ?? fallback;

interface Style { key: string; category: string; colour: string; variants: Product[] }

function groupStyles(products: Product[]): Style[] {
  const map = new Map<string, Style>();
  for (const p of products) {
    const key = `${p.category}|${p.colour}`;
    if (!map.has(key)) map.set(key, { key, category: p.category, colour: p.colour, variants: [] });
    map.get(key)!.variants.push(p);
  }
  return [...map.values()];
}

const styleName = (s: Style, lang: LanguageCode) => localisedName(s.variants[0]!, lang);
const inStockSizes = (s: Style) => s.variants.filter((v) => v.stock > 0).map((v) => v.size);
const sizesText = (sizes: string[], lang: LanguageCode) => (sizes.length ? sizes.join(', ') : VOCAB.none[lang as 'en-IN'] ?? 'none');

function priceText(s: Style): string {
  const prices = [...new Set(s.variants.map((v) => v.pricePaise))].sort((a, b) => a - b);
  return prices.length === 1 ? formatPaise(prices[0]!) : `${formatPaise(prices[0]!)}–${formatPaise(prices[prices.length - 1]!)}`;
}

function optionsList(styles: Style[], lang: LanguageCode): string {
  return styles.map((s) => `${styleName(s, lang)} (${priceText(s)})`).join(', ');
}

const minPrice = (s: Style) => Math.min(...s.variants.map((v) => v.pricePaise));
const byPrice = (a: Style, b: Style) => minPrice(a) - minPrice(b) || a.key.localeCompare(b.key);

/** "Black Leather Jacket – ₹1,899 (M, L, XL)": name, price and the sizes actually in stock. */
function stockLine(s: Style, lang: LanguageCode): string {
  return `${styleName(s, lang)} – ${priceText(s)} (${sizesText(inStockSizes(s), lang)})`;
}

const MAX_LISTED = 5;
function stockLines(styles: Style[], lang: LanguageCode): string {
  const shown = styles.slice(0, MAX_LISTED).map((s) => stockLine(s, lang)).join('; ');
  return styles.length > MAX_LISTED ? `${shown}; …` : shown;
}

/** "black or brown" / "काला या भूरा" */
function orList(words: string[], lang: LanguageCode): string {
  if (words.length <= 1) return words.join('');
  const or = loc(VOCAB.or, lang, 'or');
  return `${words.slice(0, -1).join(', ')} ${or} ${words.at(-1)}`;
}

/** Spoken input below this recogniser confidence never triggers an action without being repeated. */
export const MIN_ACTION_CONFIDENCE = 0.6;
const ACTION_INTENTS: Intent[] = ['add_to_cart', 'discount_request', 'prepare_order'];

/** How a correction is phrased in each language: "XL" instead of "Excel" / "Excel" के बजाय "XL". */
function changesText(corrections: Correction[], lang: LanguageCode, style: 'instead' | 'as'): string {
  return corrections.map((c) => {
    if (style === 'as') return lang === 'en-IN' || !VOCAB.as[lang] ? `"${c.from}" as "${c.to}"` : `"${c.from}" ${VOCAB.as[lang]} "${c.to}"`;
    const insteadOf = loc(VOCAB.insteadOf, lang, 'instead of');
    return lang === 'en-IN' || !VOCAB.insteadOf[lang] ? `"${c.to}" ${insteadOf} "${c.from}"` : `"${c.from}" ${insteadOf} "${c.to}"`;
  }).join(', ');
}

/** A bare yes/no answer to a pending confirmation. Anything longer is treated as a new request. */
export function confirmationAnswer(english: string): 'yes' | 'no' | null {
  const t = english.toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(yes|yeah|yep|yup|ya|haan|han|ji|ji haan|haan ji|correct|right|sure|ok|okay|confirm|please do|do it|go ahead|add it|yes please|yes add it|yes that's right|yes correct)( please)?$/.test(t)) return 'yes';
  if (/^(no|nope|nahi|nahin|wrong|not that|cancel)( (thanks|thank you|that's wrong|that is wrong|wrong))?$/.test(t)) return 'no';
  return null;
}

const CATEGORY_WORD: Record<string, string> = { trousers: 'trousers', jeans: 'jeans' };

/** How each reply template is handled, so staff always see what the conversation is waiting for. */
const KEY_HANDLING: Partial<Record<TemplateKey, MessageHandling>> = {
  need_product: 'clarification', need_colour: 'clarification', need_size: 'clarification', need_budget: 'clarification',
  confirm_meaning: 'clarification', confirm_choice: 'clarification', confirm_cancelled: 'clarification', unclear_speech: 'clarification',
  need_product_for_size: 'clarification', need_product_for_more: 'clarification', recommend_need_info: 'clarification', discount_need_items: 'clarification',
  order_ready: 'awaiting_confirmation', size_available_add: 'awaiting_confirmation', farewell_cart: 'awaiting_confirmation',
  discount_requested: 'routed_for_approval', discount_requested_pct: 'routed_for_approval', discount_pending: 'routed_for_approval',
  escalated: 'needs_shopkeeper', escalated_untranslated: 'needs_shopkeeper', not_understood: 'needs_shopkeeper', untranslatable: 'needs_shopkeeper',
};
export const handlingFor = (key: TemplateKey): MessageHandling => KEY_HANDLING[key] ?? 'sam_answered';

/** Derives what the conversation is waiting for from its real messages and requests. */
export function conversationState(status: string, messages: ConversationMessage[], pendingDiscount: boolean): ConversationSnapshot['state'] {
  if (status === 'ordered') return { state: 'ordered', reason: 'The customer confirmed the order' };
  if (status === 'closed') return { state: 'closed', reason: 'Conversation closed' };
  if (pendingDiscount) return { state: 'waiting_for_shopkeeper', reason: 'A discount request needs a decision' };
  const lastCustomer = [...messages].reverse().find((m) => m.speaker === 'customer');
  if (!lastCustomer) return { state: 'idle', reason: 'Waiting for the customer to speak' };
  const after = messages.filter((m) => m.id > lastCustomer.id);
  if (after.some((m) => m.speaker === 'shopkeeper')) return { state: 'sam_answered', reason: 'The shopkeeper replied' };
  switch (lastCustomer.handling) {
    case 'needs_shopkeeper': return { state: 'waiting_for_shopkeeper', reason: 'SAM could not answer this; the shopkeeper needs to reply' };
    case 'clarification': return { state: 'clarification_required', reason: 'SAM asked the customer to clarify' };
    case 'awaiting_confirmation': return { state: 'awaiting_customer_confirmation', reason: 'Waiting for the customer to confirm' };
    case 'routed_for_approval': return { state: 'waiting_for_shopkeeper', reason: 'Sent to staff for approval' };
    default: return { state: 'sam_answered', reason: 'SAM answered automatically from the shop’s records' };
  }
}

export interface TurnInput { inputMode?: 'voice' | 'text' | 'demo-phrase'; confidence?: number }

/**
 * Orchestrates a conversation turn: translate → understand (deterministic intent) →
 * act through validated services → reply with localised templates.
 */
export class ConversationService {
  constructor(private readonly db: Db, private readonly voice: VoiceService) {}

  snapshot(sessionId: string): ConversationSnapshot {
    const session = getSession(this.db, sessionId);
    const messages = listMessages(this.db, sessionId);
    const discountRequests = listDiscountRequests(this.db, { sessionId });
    return {
      session,
      messages,
      quote: quoteForSession(this.db, sessionId),
      discountRequests,
      state: conversationState(session.status, messages, discountRequests.some((d) => d.status === 'pending')),
    };
  }

  /** Translate `text` for a listener, reporting honestly when translation is not possible. */
  async renderFor(text: string, from: LanguageCode, to: LanguageCode): Promise<RenderedText> {
    if (from === to) return { text, language: to, status: 'original', provider: 'none' };
    const r = await this.voice.translate(text, from, to);
    if (r.status === 'translated' || r.status === 'same-language') return { text: r.text, language: to, status: 'translated', provider: r.provider, note: r.note };
    return { text: null, language: to, status: r.status === 'error' ? 'error' : 'unsupported', provider: r.provider, note: r.note };
  }

  /** Render a reply template; non-template languages are translated from English when a provider can. */
  async renderTemplate(part: ReplyPart, lang: LanguageCode): Promise<RenderedText> {
    if (hasTemplate(part.key, lang)) {
      return { text: fillTemplate(part.key, lang, part.vars(lang)), language: lang, status: 'template', provider: 'template' };
    }
    const english = fillTemplate(part.key, 'en-IN', part.vars('en-IN'));
    const r = await this.voice.translate(english, 'en-IN', lang);
    if (r.status === 'translated') return { text: r.text, language: lang, status: 'translated', provider: r.provider };
    return {
      text: english, language: 'en-IN', status: 'unsupported', provider: 'template',
      note: `No reply template for this language and no translation provider available – shown in English.`,
    };
  }

  private async postAssistant(sessionId: string, reply: Reply): Promise<void> {
    const session = getSession(this.db, sessionId);
    const render = async (part: ReplyPart, lang: LanguageCode): Promise<RenderedText> => {
      const main = await this.renderTemplate(part, lang);
      if (!reply.note || !main.text) return main;
      const note = await this.renderTemplate(reply.note, main.language);
      return note.text ? { ...main, text: `${note.text} ${main.text}` } : main;
    };
    const [forCustomer, forShopkeeper] = await Promise.all([
      render(reply.customer, session.customerLanguage),
      render(reply.shopkeeper ?? reply.customer, session.shopkeeperLanguage),
    ]);
    const english = fillTemplate(reply.customer.key, 'en-IN', reply.customer.vars('en-IN'));
    addMessage(this.db, {
      sessionId,
      speaker: 'assistant',
      original: { text: reply.note ? `${fillTemplate(reply.note.key, 'en-IN', reply.note.vars('en-IN'))} ${english}` : english, language: 'en-IN' },
      forCustomer,
      forShopkeeper,
      intent: reply.intent,
      handling: handlingFor(reply.customer.key),
      productIds: reply.productIds,
    });
  }

  /**
   * One customer message. Typed text, demo phrases and recognised speech all
   * take this same path; only the clarification rule below looks at how it arrived.
   */
  async customerTurn(sessionId: string, text: string, language: LanguageCode, input: TurnInput = {}): Promise<ConversationSnapshot> {
    let session = getSession(this.db, sessionId);
    assertActive(session);
    if (language !== session.customerLanguage) session = updateSession(this.db, sessionId, { customerLanguage: language });

    // A pending interpretation ("Did you mean …? Say yes") is valid for exactly one turn.
    const pending = session.focus.pending;
    if (pending) {
      const { pending: _done, ...rest } = session.focus;
      session = updateSession(this.db, sessionId, { focus: rest });
    }

    const [pivot, forShopkeeper] = await Promise.all([
      language === 'en-IN' ? Promise.resolve<RenderedText>({ text, language, status: 'original', provider: 'none' }) : this.renderFor(text, language, 'en-IN'),
      this.renderFor(text, language, session.shopkeeperLanguage),
    ]);
    const english = pivot.text;
    const fromVoice = input.inputMode === 'voice';
    // Confidence 0 means the browser did not report one, which is treated as unknown, not low.
    const lowConfidence = fromVoice && input.confidence !== undefined && input.confidence > 0 && input.confidence < MIN_ACTION_CONFIDENCE;
    // Speech only: catalogue-aware correction of misheard shop words. Typed text is taken as typed.
    const norm = english && fromVoice ? normaliseTranscript(english, catalogueVocabulary(this.db)) : null;
    const answer = pending && english ? confirmationAnswer(english) : null;

    let parsed: ParsedUtterance = { intent: 'unknown' };
    let reply: Reply;
    if (!english) {
      reply = { intent: 'unknown', customer: { key: 'escalated_untranslated', vars: noVars }, productIds: [] };
    } else if (answer === 'yes' && pending) {
      parsed = this.parse(pending.text);
      if (lowConfidence) {
        this.setPending(sessionId, pending.text);
        reply = { intent: parsed.intent, customer: { key: 'unclear_speech', vars: () => ({ heard: text }) }, productIds: [] };
      } else {
        reply = this.handle(sessionId, parsed); // the customer confirmed this exact interpretation
      }
    } else if (answer === 'no') {
      reply = { intent: 'unknown', customer: { key: 'confirm_cancelled', vars: noVars }, productIds: [] };
    } else {
      parsed = this.parse(norm?.text ?? english);
      if (norm && norm.ambiguous.length > 0) {
        reply = this.confirmAmbiguous(sessionId, text, norm, parsed.intent);
      } else if (lowConfidence && ACTION_INTENTS.includes(parsed.intent)) {
        // A low-confidence recognition must not change the order: ask the customer to repeat instead.
        reply = { intent: parsed.intent, customer: { key: 'unclear_speech', vars: () => ({ heard: text }) }, productIds: [] };
      } else if (norm && norm.corrections.length > 0 && ACTION_INTENTS.includes(parsed.intent)) {
        // A corrected transcript may answer questions, but it never changes the order without a yes.
        this.setPending(sessionId, norm.text);
        const corrections = norm.corrections;
        reply = { intent: parsed.intent, customer: { key: 'confirm_meaning', vars: (lang) => ({ heard: text, changes: changesText(corrections, lang, 'instead') }) }, productIds: [] };
      } else {
        reply = this.handle(sessionId, parsed);
        if (norm && norm.corrections.length > 0) {
          const corrections = norm.corrections;
          reply.note = { key: 'understood_as', vars: (lang) => ({ changes: changesText(corrections, lang, 'as') }) };
        }
      }
    }

    const handling = handlingFor(reply.customer.key);
    // While an earlier question is still waiting for the shopkeeper, SAM does not repeat its hand-over message.
    const previous = listMessages(this.db, sessionId);
    const lastCustomer = [...previous].reverse().find((m) => m.speaker === 'customer');
    const alreadyWaiting = handling === 'needs_shopkeeper' && lastCustomer?.handling === 'needs_shopkeeper'
      && !previous.some((m) => m.speaker === 'shopkeeper' && m.id > lastCustomer.id);

    addMessage(this.db, {
      sessionId,
      speaker: 'customer',
      original: { text, language },
      forCustomer: { text, language, status: 'original', provider: 'none' },
      forShopkeeper,
      intent: parsed.intent,
      handling,
    });
    this.rememberShown(sessionId, reply.productIds);
    if (!alreadyWaiting) await this.postAssistant(sessionId, reply);
    return this.snapshot(sessionId);
  }

  /** Parses English text, also recognising categories and colours the owner added to the catalogue. */
  parse(text: string): ParsedUtterance {
    const v = catalogueVocabulary(this.db);
    return parseUtterance(text, { categories: [...new Set(v.categories.values())], colours: [...v.colours] });
  }

  /** Ambiguous reading: ask, showing what was heard. A single-candidate reading can be confirmed with "yes". */
  private confirmAmbiguous(sessionId: string, heard: string, norm: NormalisedTranscript, intent: Intent): Reply {
    const multi = norm.ambiguous.find((c) => c.candidates.length > 1);
    if (multi) {
      return {
        intent,
        customer: { key: 'confirm_choice', vars: (lang) => ({ heard, from: multi.from, options: multi.candidates.map((c) => `"${c}"`).join(` ${loc(VOCAB.or, lang, 'or')} `) }) },
        productIds: [],
      };
    }
    let candidate = norm.text;
    for (const c of norm.ambiguous) candidate = candidate.replace(c.from, c.to);
    this.setPending(sessionId, candidate);
    const changes = [...norm.corrections, ...norm.ambiguous];
    return { intent, customer: { key: 'confirm_meaning', vars: (lang) => ({ heard, changes: changesText(changes, lang, 'instead') }) }, productIds: [] };
  }

  private setPending(sessionId: string, text: string): void {
    const focus = getSession(this.db, sessionId).focus;
    updateSession(this.db, sessionId, { focus: { ...focus, pending: { text } } });
  }

  /** Records which styles a reply showed, so "other options" can exclude them. */
  private rememberShown(sessionId: string, productIds: number[]): void {
    if (productIds.length === 0) return;
    const keys = [...getProductsByIds(this.db, productIds).values()].map((p) => `${p.category}|${p.colour}`);
    const focus = getSession(this.db, sessionId).focus;
    const shown = [...new Set([...(focus.shown ?? []), ...keys])].slice(-60);
    updateSession(this.db, sessionId, { focus: { ...focus, shown } });
  }

  /** Shopkeeper speech is relayed (translated) to the customer. It never changes prices or stock. */
  async shopkeeperTurn(sessionId: string, text: string, language: LanguageCode): Promise<ConversationSnapshot> {
    let session = getSession(this.db, sessionId);
    assertActive(session);
    if (language !== session.shopkeeperLanguage) session = updateSession(this.db, sessionId, { shopkeeperLanguage: language });
    const forCustomer = await this.renderFor(text, language, session.customerLanguage);
    addMessage(this.db, {
      sessionId,
      speaker: 'shopkeeper',
      original: { text, language },
      forCustomer,
      forShopkeeper: { text, language, status: 'original', provider: 'none' },
      intent: 'relay',
      handling: 'shopkeeper_reply',
    });
    return this.snapshot(sessionId);
  }

  async announceDiscountDecision(request: DiscountRequest): Promise<void> {
    const quote = quoteForSession(this.db, request.sessionId);
    const total = formatPaise(quote.totalPaise);
    const reply: Reply = request.status === 'approved'
      ? { intent: 'discount_request', customer: { key: 'discount_approved', vars: () => ({ percent: formatBps(request.approvedBps!), total }) }, productIds: [] }
      : { intent: 'discount_request', customer: { key: 'discount_rejected', vars: () => ({ total }) }, productIds: [] };
    await this.postAssistant(request.sessionId, reply);
  }

  async announceOrder(order: Order): Promise<void> {
    if (!order.sessionId) return;
    await this.postAssistant(order.sessionId, {
      intent: 'prepare_order',
      customer: { key: 'order_confirmed', vars: () => ({ orderNumber: order.orderNumber, total: formatPaise(order.totalPaise) }) },
      productIds: [],
    });
  }

  async greet(sessionId: string): Promise<void> {
    const store = getStoreSettings(this.db);
    await this.postAssistant(sessionId, { intent: 'greeting', customer: { key: 'greeting', vars: () => ({ store: store.name }) }, productIds: [] });
  }

  // ---------------------------------------------------------------------------
  // Intent handlers. All reads/writes go through validated services.
  // ---------------------------------------------------------------------------

  private resolveFocus(sessionId: string, parsed: ParsedUtterance): ConversationFocus {
    const session = getSession(this.db, sessionId);
    const prev = session.focus;
    const categoryChanged = parsed.category && parsed.category !== prev.category;
    // Switching from one product line to another is a new search: its budget and occasion do not carry over.
    const switchedLine = categoryChanged && !!prev.category;
    const focus: ConversationFocus = {
      category: parsed.category ?? prev.category,
      colour: parsed.clearColour ? undefined : parsed.colour ?? (categoryChanged ? undefined : prev.colour),
      size: parsed.clearSize ? undefined : parsed.size ?? (categoryChanged ? undefined : prev.size),
      maxPricePaise: parsed.clearBudget ? undefined : parsed.maxBudgetPaise ?? (switchedLine ? undefined : prev.maxPricePaise),
      use: parsed.use ?? (switchedLine ? undefined : prev.use),
      shown: prev.shown,
    };
    updateSession(this.db, sessionId, { focus });
    return focus;
  }

  handle(sessionId: string, parsed: ParsedUtterance): Reply {
    const intent = parsed.intent;
    const simple = (key: TemplateKey, vars: Vars = noVars, productIds: number[] = []): Reply => ({ intent, customer: { key, vars }, productIds });

    switch (intent) {
      case 'greeting': {
        const store = getStoreSettings(this.db);
        return simple('greeting', () => ({ store: store.name }));
      }
      case 'thanks':
        return simple('thanks');
      case 'farewell':
        return this.handleFarewell(sessionId);
      case 'recommendation':
        return this.handleRecommendation(sessionId, parsed);
      case 'more_options':
        return this.handleMoreOptions(sessionId, parsed);
      case 'size_request':
        return this.handleSizeRequest(sessionId, parsed);
      case 'stock_check':
        // "Is XL available?" about the product under discussion: answer per style, available or not.
        if (parsed.size && !parsed.category) return this.handleSizeRequest(sessionId, parsed);
        break;
      case 'unknown':
      case 'relay':
        // SAM does not guess: unsupported requests go to the shopkeeper.
        return simple('escalated');
      case 'discount_request':
        return this.handleDiscount(sessionId, parsed);
      case 'prepare_order':
        return this.handlePrepareOrder(sessionId);
      default:
        break;
    }

    const focus = this.resolveFocus(sessionId, parsed);
    if (intent === 'product_search') {
      if (focus.maxPricePaise !== undefined) return this.handleBudgetSearch(focus, focus.maxPricePaise);
      if (parsed.mentionsBudget) return simple('need_budget');
    }
    if (!focus.category && !focus.colour) return simple('need_product');
    const products = listProducts(this.db, { category: focus.category, colour: focus.colour });
    const styles = groupStyles(products);
    const query = (lang: LanguageCode) => {
      const cat = focus.category ? loc(VOCAB.category[focus.category], lang, focus.category) : '';
      const col = focus.colour ? loc(VOCAB.colour[focus.colour], lang, focus.colour) : '';
      return [cat, col ? `(${col})` : ''].filter(Boolean).join(' ') || '?';
    };
    if (styles.length === 0) return simple('not_found', (lang) => ({ query: query(lang) }));
    const ids = (list: Product[]) => list.slice(0, 12).map((p) => p.id);

    if (intent === 'colour_enquiry' || (styles.length > 1 && intent !== 'add_to_cart')) {
      // Several styles match: list them so the customer can choose.
      if (intent === 'stock_check' && focus.size) {
        const withSize = products.filter((p) => p.size === focus.size && p.stock > 0);
        if (withSize.length) return simple('options_list', (lang) => ({ list: withSize.map((p) => `${localisedName(p, lang)} – ${p.size}: ${p.stock}`).join(', ') }), ids(withSize));
      }
      return simple('options_list', (lang) => ({ list: optionsList(styles, lang) }), ids(styles.map((s) => s.variants.find((v) => v.stock > 0) ?? s.variants[0]!)));
    }

    if (intent === 'add_to_cart') return this.handleAddToCart(sessionId, parsed, focus, styles);

    const style = styles[0]!;
    const name = (lang: LanguageCode) => styleName(style, lang);
    const sizes = (lang: LanguageCode) => sizesText(inStockSizes(style), lang);
    const variant = focus.size ? style.variants.find((v) => v.size === focus.size) : undefined;

    switch (intent) {
      case 'product_search':
        if (inStockSizes(style).length === 0) return simple('none_in_stock', (lang) => ({ name: name(lang) }), ids(style.variants));
        return simple('style_summary', (lang) => ({ name: name(lang), price: priceText(style), sizes: sizes(lang) }), ids(style.variants));
      case 'size_enquiry':
        if (inStockSizes(style).length === 0) return simple('none_in_stock', (lang) => ({ name: name(lang) }), ids(style.variants));
        return simple('sizes_available', (lang) => ({ name: name(lang), sizes: sizes(lang) }), ids(style.variants));
      case 'price_check':
        if (variant) return simple('price_one', (lang) => ({ name: name(lang), size: variant.size, price: formatPaise(variant.pricePaise) }), [variant.id]);
        if (focus.size) return simple('size_not_made', (lang) => ({ name: name(lang), size: focus.size!, sizes: sizes(lang) }), ids(style.variants));
        return simple('price_style', (lang) => ({ name: name(lang), price: priceText(style) }), ids(style.variants));
      case 'stock_check':
        if (!focus.size) return simple('sizes_available', (lang) => ({ name: name(lang), sizes: sizes(lang) }), ids(style.variants));
        if (!variant) return simple('size_not_made', (lang) => ({ name: name(lang), size: focus.size!, sizes: sizes(lang) }), ids(style.variants));
        if (variant.stock > 0) {
          return simple('in_stock', (lang) => ({ name: name(lang), size: variant.size, stock: variant.stock, price: formatPaise(variant.pricePaise) }), [variant.id]);
        }
        return simple('out_of_stock', (lang) => ({ name: name(lang), size: variant.size, sizes: sizes(lang) }), ids(style.variants));
      default:
        return simple('not_understood');
    }
  }

  private handleAddToCart(sessionId: string, parsed: ParsedUtterance, focus: ConversationFocus, styles: Style[]): Reply {
    const intent: Intent = 'add_to_cart';
    if (styles.length > 1) {
      return { intent, customer: { key: 'need_colour', vars: (lang) => ({ list: optionsList(styles, lang) }) }, productIds: styles.map((s) => s.variants[0]!.id) };
    }
    const style = styles[0]!;
    const name = (lang: LanguageCode) => styleName(style, lang);
    const sizes = (lang: LanguageCode) => sizesText(inStockSizes(style), lang);
    const size = focus.size ?? (style.variants.length === 1 ? style.variants[0]!.size : undefined);
    if (!size) return { intent, customer: { key: 'need_size', vars: (lang) => ({ name: name(lang), sizes: sizes(lang) }) }, productIds: style.variants.map((v) => v.id) };
    const variant = style.variants.find((v) => v.size === size);
    if (!variant) return { intent, customer: { key: 'size_not_made', vars: (lang) => ({ name: name(lang), size, sizes: sizes(lang) }) }, productIds: style.variants.map((v) => v.id) };
    const quantity = parsed.quantity ?? 1;
    try {
      addToCart(this.db, sessionId, variant.id, quantity);
    } catch (err) {
      if (err instanceof AppError && err.code === 'INSUFFICIENT_STOCK') {
        return { intent, customer: { key: 'insufficient', vars: (lang) => ({ name: name(lang), size, stock: variant.stock }) }, productIds: [variant.id] };
      }
      throw err;
    }
    const quote = quoteForSession(this.db, sessionId);
    return {
      intent,
      customer: { key: 'added', vars: (lang) => ({ qty: quantity, name: name(lang), size, subtotal: formatPaise(quote.totalPaise) }) },
      productIds: [variant.id],
    };
  }

  /**
   * Budget search over the real products table: only active, in-stock variants
   * priced at or below the budget. Prices and stock in the reply come from the DB.
   */
  private handleBudgetSearch(focus: ConversationFocus, budgetPaise: number): Reply {
    const intent: Intent = 'product_search';
    const budget = formatPaise(budgetPaise);
    const inStock = listProducts(this.db, { category: focus.category, colour: focus.colour }).filter((p) => p.stock > 0);
    const matches = groupStyles(inStock.filter((p) => p.pricePaise <= budgetPaise)).sort(byPrice);
    const query = (lang: LanguageCode) => {
      const cat = focus.category ? loc(VOCAB.category[focus.category], lang, focus.category) : loc(VOCAB.items, lang, 'items');
      const col = focus.colour ? loc(VOCAB.colour[focus.colour], lang, focus.colour) : '';
      return col ? `${cat} (${col})` : cat;
    };
    const variantIds = (styles: Style[]) => styles.slice(0, MAX_LISTED).flatMap((s) => s.variants.map((v) => v.id)).slice(0, 12);

    if (matches.length === 0) {
      // Nothing fits: offer real alternatives rather than inventing any.
      const above = groupStyles(inStock).sort(byPrice).slice(0, 3);
      if (above.length) {
        return { intent, customer: { key: 'budget_none_above', vars: (lang) => ({ query: query(lang), budget, list: stockLines(above, lang) }) }, productIds: variantIds(above) };
      }
      if (focus.category || focus.colour) {
        const others = groupStyles(listProducts(this.db).filter((p) => p.stock > 0 && p.pricePaise <= budgetPaise)).sort(byPrice).slice(0, 3);
        if (others.length) {
          return { intent, customer: { key: 'budget_none_other', vars: (lang) => ({ query: query(lang), budget, list: stockLines(others, lang) }) }, productIds: variantIds(others) };
        }
      }
      return { intent, customer: { key: 'budget_none', vars: () => ({ budget }) }, productIds: [] };
    }

    if (matches.length === 1) {
      const only = matches[0]!;
      const freeSizeOnly = only.variants.every((v) => v.size === 'Free Size');
      return {
        intent,
        customer: { key: 'budget_found_one', vars: (lang) => ({ budget, item: stockLine(only, lang), question: fillTemplate(freeSizeOnly ? 'q_which' : 'q_size', lang, {}) }) },
        productIds: variantIds(matches),
      };
    }

    // Ask about colour when that is what separates the options, otherwise ask which one.
    const colours = [...new Set(matches.slice(0, MAX_LISTED).map((s) => s.colour))];
    const sameCategory = new Set(matches.map((s) => s.category)).size === 1;
    const question = (lang: LanguageCode) => (sameCategory && colours.length === Math.min(matches.length, MAX_LISTED)
      ? fillTemplate('q_colour_size', lang, { colours: orList(colours.map((c) => loc(VOCAB.colour[c], lang, c)), lang) })
      : fillTemplate('q_which_size', lang, {}));
    return {
      intent,
      customer: {
        key: 'budget_found',
        vars: (lang) => ({
          count: matches.length,
          what: sameCategory && focus.category ? loc(VOCAB.category[focus.category], lang, focus.category) : loc(VOCAB.options, lang, 'options'),
          budget,
          list: stockLines(matches, lang),
          question: question(lang),
        }),
      },
      productIds: variantIds(matches),
    };
  }

  /** Explainable recommendations ranked from real, active, in-stock products (see recommender.ts). */
  private handleRecommendation(sessionId: string, parsed: ParsedUtterance): Reply {
    const intent: Intent = 'recommendation';
    // A new occasion with no product named ("something for a wedding") starts a fresh search:
    // earlier category, colour and size no longer apply. The budget is kept.
    if (parsed.use && !parsed.category) {
      const prev = getSession(this.db, sessionId).focus;
      updateSession(this.db, sessionId, { focus: { maxPricePaise: prev.maxPricePaise, use: prev.use, shown: prev.shown } });
    }
    const focus = this.resolveFocus(sessionId, parsed);
    const prefs: Preferences = {
      category: focus.category, colour: focus.colour, size: focus.size, maxPricePaise: focus.maxPricePaise,
      use: isUseCase(focus.use) ? focus.use : undefined,
    };
    if (!prefs.category && !prefs.colour && !prefs.size && prefs.maxPricePaise === undefined && !prefs.use) {
      return { intent, customer: { key: 'recommend_need_info', vars: noVars }, productIds: [] };
    }
    const result = recommend(this.db, prefs);
    const ids = (recs: Recommendation[]) => recs.flatMap((r) => r.variants.map((v) => v.id)).slice(0, 12);
    const line = (r: Recommendation, i: number, lang: LanguageCode) =>
      `${i + 1}) ${recommendationName(r, lang)} – ${priceRange(r)} (${sizesText(r.sizesInStock, lang)}): ${explain(r, lang)}`;
    const list = (recs: Recommendation[], lang: LanguageCode) => recs.map((r, i) => line(r, i, lang)).join('; ');
    const question = (lang: LanguageCode) => fillTemplate(prefs.size ? 'q_which' : 'q_which_size', lang, {});

    if (result.recommendations.length > 0) {
      const recs = result.recommendations;
      return {
        intent,
        customer: { key: recs.length === 1 ? 'recommend_one' : 'recommend_found', vars: (lang) => ({ count: recs.length, list: list(recs, lang), question: question(lang) }) },
        productIds: ids(recs),
      };
    }

    const nm = result.noMatch!;
    const why = (lang: LanguageCode): string => {
      const category = nm.category ? loc(VOCAB.category[nm.category], lang, nm.category) : '';
      switch (nm.reason) {
        case 'category_out_of_stock': return fillTemplate('why_none_category', lang, { category });
        case 'over_budget': return fillTemplate('why_none_budget', lang, { category, price: formatPaise(nm.cheapestPaise!), budget: formatPaise(nm.budgetPaise!) });
        case 'no_use_match': return fillTemplate('why_none_use', lang, { use: loc(VOCAB.use[nm.use!], lang, nm.use!) });
        default: return fillTemplate('why_none_stock', lang, {});
      }
    };
    if (result.alternatives.length === 0) return { intent, customer: { key: 'recommend_nothing', vars: (lang) => ({ why: why(lang) }) }, productIds: [] };
    const alts = result.alternatives;
    return {
      intent,
      customer: { key: 'recommend_none', vars: (lang) => ({ why: why(lang), list: list(alts, lang), question: question(lang) }) },
      productIds: ids(alts),
    };
  }

  /**
   * A size for the product under discussion ("I want an XL"). Answers availability
   * for that size explicitly, per style, and never adds to the order without a yes.
   */
  private handleSizeRequest(sessionId: string, parsed: ParsedUtterance): Reply {
    const intent: Intent = parsed.intent;
    const size = parsed.size!;
    const focus = this.resolveFocus(sessionId, parsed);
    if (!focus.category && !focus.colour) return { intent, customer: { key: 'need_product_for_size', vars: () => ({ size }) }, productIds: [] };
    let styles = groupStyles(listProducts(this.db, { category: focus.category, colour: focus.colour }));
    const budget = focus.maxPricePaise;
    if (budget !== undefined) {
      const affordable = styles.filter((st) => st.variants.some((v) => v.pricePaise <= budget));
      if (affordable.length) styles = affordable;
    }
    const query = (lang: LanguageCode) => [
      focus.category ? loc(VOCAB.category[focus.category], lang, focus.category) : '',
      focus.colour ? `(${loc(VOCAB.colour[focus.colour], lang, focus.colour)})` : '',
    ].filter(Boolean).join(' ');
    if (styles.length === 0) return { intent, customer: { key: 'not_found', vars: (lang) => ({ query: query(lang) }) }, productIds: [] };

    const inSize = (st: Style) => st.variants.find((v) => v.size === size && v.stock > 0);
    if (styles.length === 1) {
      const style = styles[0]!;
      const name = (lang: LanguageCode) => styleName(style, lang);
      const sizes = (lang: LanguageCode) => sizesText(inStockSizes(style), lang);
      const variant = style.variants.find((v) => v.size === size);
      const ids = style.variants.map((v) => v.id);
      if (!variant) return { intent, customer: { key: 'size_not_made', vars: (lang) => ({ name: name(lang), size, sizes: sizes(lang) }) }, productIds: ids };
      if (variant.stock === 0) return { intent, customer: { key: 'out_of_stock', vars: (lang) => ({ name: name(lang), size, sizes: sizes(lang) }) }, productIds: ids };
      const price = formatPaise(variant.pricePaise);
      if (parsed.wantsToBuy) {
        const qty = parsed.quantity ?? 1;
        this.setPending(sessionId, `I want ${qty} ${style.colour} ${CATEGORY_WORD[style.category] ?? style.category} in size ${size}`);
        return { intent, customer: { key: 'size_available_add', vars: (lang) => ({ name: name(lang), size, stock: variant.stock, price, qty }) }, productIds: [variant.id] };
      }
      return { intent, customer: { key: 'in_stock', vars: (lang) => ({ name: name(lang), size, stock: variant.stock, price }) }, productIds: [variant.id] };
    }

    const available = styles.filter((st) => inSize(st));
    const unavailable = styles.filter((st) => !inSize(st));
    const inStockWord = (lang: LanguageCode) => loc(VOCAB.inStock, lang, 'in stock');
    const availableText = (lang: LanguageCode) => available.map((st) => {
      const v = inSize(st)!;
      return `${styleName(st, lang)} – ${formatPaise(v.pricePaise)} (${v.stock} ${inStockWord(lang)})`;
    }).join('; ');
    const unavailableText = (lang: LanguageCode) => unavailable.map((st) => `${styleName(st, lang)} (${inStockWord(lang)}: ${sizesText(inStockSizes(st), lang)})`).join('; ');
    const ids = [...available.map((st) => inSize(st)!.id), ...unavailable.flatMap((st) => st.variants.filter((v) => v.stock > 0).map((v) => v.id))].slice(0, 12);
    if (available.length === 0) {
      return { intent, customer: { key: 'size_none', vars: (lang) => ({ size, what: query(lang) || loc(VOCAB.options, lang, 'options'), unavailable: unavailableText(lang) }) }, productIds: ids };
    }
    if (unavailable.length === 0) return { intent, customer: { key: 'size_all', vars: (lang) => ({ size, available: availableText(lang) }) }, productIds: ids };
    return { intent, customer: { key: 'size_some', vars: (lang) => ({ size, available: availableText(lang), unavailable: unavailableText(lang) }) }, productIds: ids };
  }

  /** "Show me other options": real in-stock styles not already shown in this conversation. */
  private handleMoreOptions(sessionId: string, parsed: ParsedUtterance): Reply {
    const intent: Intent = 'more_options';
    const focus = this.resolveFocus(sessionId, parsed);
    const shown = new Set(focus.shown ?? []);
    if (!focus.category && shown.size === 0) return { intent, customer: { key: 'need_product_for_more', vars: noVars }, productIds: [] };
    // Earlier colour/size narrowing does not apply to "something different".
    updateSession(this.db, sessionId, { focus: { ...focus, colour: undefined, size: undefined } });

    const inStock = listProducts(this.db, { category: focus.category }).filter((p) => p.stock > 0);
    const budget = focus.maxPricePaise;
    const fresh = (list: Product[]) => groupStyles(list).filter((st) => !shown.has(st.key)).sort(byPrice);
    const within = fresh(budget === undefined ? inStock : inStock.filter((p) => p.pricePaise <= budget));
    const what = (lang: LanguageCode) => (focus.category ? loc(VOCAB.category[focus.category], lang, focus.category) : loc(VOCAB.options, lang, 'options'));
    const ids = (styles: Style[]) => styles.slice(0, MAX_LISTED).flatMap((st) => st.variants.filter((v) => v.stock > 0).map((v) => v.id)).slice(0, 12);

    if (within.length > 0) {
      // A single new option becomes the product under discussion ("I want an XL" then refers to it).
      if (within.length === 1) updateSession(this.db, sessionId, { focus: { ...getSession(this.db, sessionId).focus, category: within[0]!.category, colour: within[0]!.colour } });
      return {
        intent,
        customer: { key: 'more_found', vars: (lang) => ({ what: what(lang), list: stockLines(within, lang), question: fillTemplate('q_which_size', lang, {}) }) },
        productIds: ids(within),
      };
    }
    if (budget !== undefined) {
      const over = fresh(inStock.filter((p) => p.pricePaise > budget));
      if (over.length > 0) {
        return { intent, customer: { key: 'more_over_budget', vars: (lang) => ({ what: what(lang), budget: formatPaise(budget), list: stockLines(over, lang) }) }, productIds: ids(over) };
      }
    }
    return { intent, customer: { key: 'more_none', vars: (lang) => ({ what: what(lang) }) }, productIds: [] };
  }

  /** Goodbye only ends the chat politely; an unconfirmed order is pointed out, never placed. */
  private handleFarewell(sessionId: string): Reply {
    const intent: Intent = 'farewell';
    const quote = quoteForSession(this.db, sessionId);
    if (quote.lines.length > 0) {
      const count = quote.lines.reduce((n, l) => n + l.quantity, 0);
      return { intent, customer: { key: 'farewell_cart', vars: () => ({ count, total: formatPaise(quote.totalPaise) }) }, productIds: [] };
    }
    const store = getStoreSettings(this.db);
    return { intent, customer: { key: 'farewell', vars: () => ({ store: store.name }) }, productIds: [] };
  }

  private handleDiscount(sessionId: string, parsed: ParsedUtterance): Reply {
    const intent: Intent = 'discount_request';
    const session = getSession(this.db, sessionId);
    if (session.cart.length === 0) return { intent, customer: { key: 'discount_need_items', vars: noVars }, productIds: [] };
    const { request, created } = requestDiscount(this.db, sessionId, parsed.discountBps ?? null);
    if (!created) return { intent, customer: { key: 'discount_pending', vars: noVars }, productIds: [] };
    const subtotal = formatPaise(request.subtotalPaiseAtRequest);
    if (request.requestedBps) {
      const percent = formatBps(request.requestedBps);
      return {
        intent,
        customer: { key: 'discount_requested_pct', vars: () => ({ percent }) },
        shopkeeper: { key: 'shop_discount_alert_pct', vars: () => ({ percent, subtotal }) },
        productIds: [],
      };
    }
    return {
      intent,
      customer: { key: 'discount_requested', vars: noVars },
      shopkeeper: { key: 'shop_discount_alert', vars: () => ({ subtotal }) },
      productIds: [],
    };
  }

  private handlePrepareOrder(sessionId: string): Reply {
    const intent: Intent = 'prepare_order';
    const quote = quoteForSession(this.db, sessionId);
    if (quote.lines.length === 0) return { intent, customer: { key: 'order_empty', vars: noVars }, productIds: [] };
    const count = quote.lines.reduce((n, l) => n + l.quantity, 0);
    return {
      intent,
      customer: { key: 'order_ready', vars: () => ({ count, total: formatPaise(quote.totalPaise) }) },
      productIds: quote.lines.map((l) => l.productId),
    };
  }
}
