import type { LanguageCode } from '../../../shared/types';

/**
 * DEMO PHRASEBOOK. A small, hand-written set of phrases for the scripted demo
 * conversation (Tamil-speaking customer, Hindi-speaking shopkeeper, English pivot).
 * Only these exact phrases (and their listed spoken variants) are translated in
 * demo mode. Anything else is reported as unsupported – never guessed.
 */
export interface Phrase {
  id: string;
  speaker: 'customer' | 'shopkeeper';
  /** Canonical text in each language. */
  texts: Partial<Record<LanguageCode, string>>;
  /** Extra accepted input forms, e.g. how browser speech recognition tends to write them. */
  variants?: Partial<Record<LanguageCode, string[]>>;
}

export const PHRASEBOOK: Phrase[] = [
  {
    id: 'c-hello', speaker: 'customer',
    texts: { 'en-IN': 'Hello', 'hi-IN': 'नमस्ते', 'ta-IN': 'வணக்கம்' },
    variants: { 'en-IN': ['hi', 'namaste'], 'hi-IN': ['नमस्कार'] },
  },
  {
    id: 'c-blue-shirts', speaker: 'customer',
    texts: { 'en-IN': 'Do you have blue shirts?', 'hi-IN': 'क्या आपके पास नीली शर्ट है?', 'ta-IN': 'உங்களிடம் நீல சட்டை இருக்கிறதா?' },
    variants: { 'en-IN': ['do you have blue shirt', 'do you have a blue shirt'], 'hi-IN': ['क्या आपके पास नीली शर्ट हैं'], 'ta-IN': ['உங்களிடம் நீல சட்டை இருக்கா', 'நீல சட்டை இருக்கிறதா'] },
  },
  {
    id: 'c-sizes', speaker: 'customer',
    texts: { 'en-IN': 'What sizes are available?', 'hi-IN': 'कौन-कौन से साइज़ उपलब्ध हैं?', 'ta-IN': 'என்னென்ன அளவுகள் உள்ளன?' },
    variants: { 'en-IN': ['which sizes are available', 'what sizes do you have'], 'hi-IN': ['कौन कौन से साइज उपलब्ध हैं', 'कौन से साइज़ उपलब्ध हैं'], 'ta-IN': ['என்ன அளவுகள் உள்ளன'] },
  },
  {
    id: 'c-price-blue-l', speaker: 'customer',
    texts: { 'en-IN': 'How much is the blue shirt in size L?', 'hi-IN': 'L साइज़ की नीली शर्ट कितने की है?', 'ta-IN': 'L அளவு நீல சட்டை என்ன விலை?' },
    variants: { 'en-IN': ['how much is the blue shirt in size l', 'what is the price of the blue shirt in size l'], 'hi-IN': ['एल साइज़ की नीली शर्ट कितने की है', 'एल साइज की नीली शर्ट कितने की है'], 'ta-IN': ['எல் அளவு நீல சட்டை என்ன விலை'] },
  },
  {
    id: 'c-want-two-blue-l', speaker: 'customer',
    texts: { 'en-IN': 'I want two blue shirts in size L.', 'hi-IN': 'मुझे L साइज़ में दो नीली शर्ट चाहिए।', 'ta-IN': 'எனக்கு L அளவில் இரண்டு நீல சட்டைகள் வேண்டும்.' },
    variants: { 'en-IN': ['i want 2 blue shirts in size l'], 'hi-IN': ['मुझे एल साइज़ में दो नीली शर्ट चाहिए', 'मुझे एल साइज में 2 नीली शर्ट चाहिए'], 'ta-IN': ['எனக்கு எல் அளவில் இரண்டு நீல சட்டைகள் வேண்டும்', 'எனக்கு எல் அளவில் 2 நீல சட்டைகள் வேண்டும்'] },
  },
  {
    id: 'c-black-trousers-l', speaker: 'customer',
    texts: { 'en-IN': 'Do you have black trousers in size L?', 'hi-IN': 'क्या L साइज़ में काली पैंट है?', 'ta-IN': 'L அளவில் கருப்பு பேன்ட் இருக்கிறதா?' },
    variants: { 'hi-IN': ['क्या एल साइज़ में काली पैंट है', 'क्या एल साइज में काली पैंट है'], 'ta-IN': ['எல் அளவில் கருப்பு பேன்ட் இருக்கிறதா'] },
  },
  {
    id: 'c-want-one-trousers-l', speaker: 'customer',
    texts: { 'en-IN': 'I want one pair of black trousers in size L.', 'hi-IN': 'मुझे L साइज़ में एक काली पैंट चाहिए।', 'ta-IN': 'எனக்கு L அளவில் ஒரு கருப்பு பேன்ட் வேண்டும்.' },
    variants: { 'hi-IN': ['मुझे एल साइज़ में एक काली पैंट चाहिए', 'मुझे एल साइज में एक काली पैंट चाहिए'], 'ta-IN': ['எனக்கு எல் அளவில் ஒரு கருப்பு பேன்ட் வேண்டும்'] },
  },
  {
    id: 'c-jacket-budget', speaker: 'customer',
    texts: { 'en-IN': 'I want to buy a leather jacket. My budget is 2000 rupees.', 'hi-IN': 'मुझे लेदर जैकेट ख़रीदनी है। मेरा बजट 2000 रुपये है।', 'ta-IN': 'எனக்கு லெதர் ஜாக்கெட் வாங்க வேண்டும். என் பட்ஜெட் 2000 ரூபாய்.' },
    variants: { 'en-IN': ['i want to buy a leather jacket my budget is 2000 rupees'], 'hi-IN': ['मुझे लेदर जैकेट खरीदनी है मेरा बजट 2000 रुपये है'], 'ta-IN': ['எனக்கு லெதர் ஜாக்கெட் வேண்டும் என் பட்ஜெட் 2000 ரூபாய்'] },
  },
  {
    id: 'c-discount-10', speaker: 'customer',
    texts: { 'en-IN': 'Can I get a 10 percent discount?', 'hi-IN': 'क्या मुझे 10 प्रतिशत छूट मिल सकती है?', 'ta-IN': 'எனக்கு 10 சதவீதம் தள்ளுபடி கிடைக்குமா?' },
    variants: { 'en-IN': ['can i get a 10% discount', 'can i get 10 percent discount'], 'hi-IN': ['क्या मुझे 10% छूट मिल सकती है', 'क्या मुझे दस प्रतिशत छूट मिल सकती है'], 'ta-IN': ['எனக்கு 10% தள்ளுபடி கிடைக்குமா', 'எனக்கு பத்து சதவீதம் தள்ளுபடி கிடைக்குமா'] },
  },
  {
    id: 'c-prepare-order', speaker: 'customer',
    texts: { 'en-IN': 'Please prepare my order.', 'hi-IN': 'कृपया मेरा ऑर्डर तैयार कीजिए।', 'ta-IN': 'தயவுசெய்து என் ஆர்டரை தயார் செய்யுங்கள்.' },
    variants: { 'hi-IN': ['मेरा ऑर्डर तैयार कीजिए', 'मेरा ऑर्डर तैयार करो'], 'ta-IN': ['என் ஆர்டரை தயார் செய்யுங்கள்'] },
  },
  {
    id: 'c-thanks', speaker: 'customer',
    texts: { 'en-IN': 'Thank you', 'hi-IN': 'धन्यवाद', 'ta-IN': 'நன்றி' },
    variants: { 'en-IN': ['thanks'], 'hi-IN': ['शुक्रिया'] },
  },
  {
    id: 's-welcome', speaker: 'shopkeeper',
    texts: { 'en-IN': 'Welcome! How can I help you?', 'hi-IN': 'आइए! मैं आपकी क्या मदद कर सकता हूँ?', 'ta-IN': 'வாருங்கள்! நான் உங்களுக்கு எப்படி உதவ முடியும்?' },
    variants: { 'hi-IN': ['आइए मैं आपकी क्या मदद कर सकता हूं', 'मैं आपकी क्या मदद कर सकता हूँ'] },
  },
  {
    id: 's-cotton', speaker: 'shopkeeper',
    texts: { 'en-IN': 'This shirt is pure cotton and very comfortable.', 'hi-IN': 'यह शर्ट शुद्ध कॉटन की है और बहुत आरामदायक है।', 'ta-IN': 'இந்த சட்டை முழுவதும் பருத்தியால் ஆனது, மிகவும் வசதியானது.' },
    variants: { 'hi-IN': ['यह शर्ट शुद्ध कॉटन की है और बहुत आरामदायक है'] },
  },
  {
    id: 's-trial', speaker: 'shopkeeper',
    texts: { 'en-IN': 'Please try it in the trial room.', 'hi-IN': 'कृपया ट्रायल रूम में पहनकर देख लीजिए।', 'ta-IN': 'தயவுசெய்து டிரையல் ரூமில் அணிந்து பாருங்கள்.' },
    variants: { 'hi-IN': ['ट्रायल रूम में पहनकर देख लीजिए'] },
  },
  {
    id: 's-pay-counter', speaker: 'shopkeeper',
    texts: { 'en-IN': 'Please pay at the counter.', 'hi-IN': 'कृपया काउंटर पर भुगतान कीजिए।', 'ta-IN': 'தயவுசெய்து கவுண்டரில் பணம் செலுத்துங்கள்.' },
    variants: { 'hi-IN': ['काउंटर पर भुगतान कीजिए', 'कृपया काउंटर पर पेमेंट कीजिए'] },
  },
  {
    id: 's-visit-again', speaker: 'shopkeeper',
    texts: { 'en-IN': 'Thank you, please visit again.', 'hi-IN': 'धन्यवाद, फिर से आइएगा।', 'ta-IN': 'நன்றி, மீண்டும் வாருங்கள்.' },
    variants: { 'hi-IN': ['धन्यवाद फिर से आइएगा', 'धन्यवाद फिर आइएगा'] },
  },
];

/** Normalises text for exact phrase matching: Unicode NFC, case, punctuation and whitespace. */
export function normalisePhrase(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[​-‍]/g, '')
    .replace(/[.,!?;:"'“”‘’()\[\]।॥-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Finds the phrase whose canonical text or listed variant in `language` matches exactly (after normalisation). */
export function findPhrase(text: string, language: LanguageCode): Phrase | null {
  const needle = normalisePhrase(text);
  if (!needle) return null;
  for (const phrase of PHRASEBOOK) {
    const forms = [phrase.texts[language], ...(phrase.variants?.[language] ?? [])].filter((f): f is string => !!f);
    if (forms.some((f) => normalisePhrase(f) === needle)) return phrase;
  }
  return null;
}

export const PHRASEBOOK_LANGUAGES: LanguageCode[] = ['en-IN', 'hi-IN', 'ta-IN'];
