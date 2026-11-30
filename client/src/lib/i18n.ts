import type { LanguageCode } from '../../../shared/types';

/** UI chrome for the customer screen. Languages without strings fall back to English. */
const STRINGS = {
  welcome: { 'en-IN': 'Welcome', 'hi-IN': 'स्वागत है', 'ta-IN': 'வரவேற்கிறோம்' },
  chooseLanguage: { 'en-IN': 'Choose your language', 'hi-IN': 'अपनी भाषा चुनिए', 'ta-IN': 'உங்கள் மொழியைத் தேர்ந்தெடுங்கள்' },
  tapToSpeak: { 'en-IN': 'Tap or hold to speak', 'hi-IN': 'बोलने के लिए दबाइए', 'ta-IN': 'பேச அழுத்துங்கள்' },
  typeInstead: { 'en-IN': 'Type your question…', 'hi-IN': 'अपना सवाल लिखिए…', 'ta-IN': 'உங்கள் கேள்வியைத் தட்டச்சு செய்யுங்கள்…' },
  yourOrder: { 'en-IN': 'Your order', 'hi-IN': 'आपका ऑर्डर', 'ta-IN': 'உங்கள் ஆர்டர்' },
  review: { 'en-IN': 'Review order', 'hi-IN': 'ऑर्डर देखें', 'ta-IN': 'ஆர்டரைப் பார்க்க' },
  confirm: { 'en-IN': 'Confirm order', 'hi-IN': 'ऑर्डर कन्फ़र्म करें', 'ta-IN': 'ஆர்டரை உறுதிசெய்' },
  back: { 'en-IN': 'Back to conversation', 'hi-IN': 'बातचीत पर वापस', 'ta-IN': 'உரையாடலுக்குத் திரும்பு' },
  newCustomer: { 'en-IN': 'New customer', 'hi-IN': 'नया ग्राहक', 'ta-IN': 'புதிய வாடிக்கையாளர்' },
  orderConfirmed: { 'en-IN': 'Order confirmed', 'hi-IN': 'ऑर्डर कन्फ़र्म हो गया', 'ta-IN': 'ஆர்டர் உறுதிசெய்யப்பட்டது' },
  payAtCounter: { 'en-IN': 'Please pay at the counter. Payment has not been taken.', 'hi-IN': 'कृपया काउंटर पर भुगतान कीजिए। अभी भुगतान नहीं हुआ है।', 'ta-IN': 'தயவுசெய்து கவுண்டரில் பணம் செலுத்துங்கள். இன்னும் பணம் பெறப்படவில்லை.' },
  discountPending: { 'en-IN': 'Discount request waiting for the shopkeeper', 'hi-IN': 'छूट का अनुरोध दुकानदार के पास है', 'ta-IN': 'தள்ளுபடி கோரிக்கை கடைக்காரரிடம் உள்ளது' },
  confirmQuestion: { 'en-IN': 'Please check your items. Nothing is ordered until you confirm.', 'hi-IN': 'कृपया अपना सामान जाँचिए। कन्फ़र्म करने तक कोई ऑर्डर नहीं बनेगा।', 'ta-IN': 'உங்கள் பொருட்களைச் சரிபாருங்கள். நீங்கள் உறுதிசெய்யும் வரை ஆர்டர் செய்யப்படாது.' },
} satisfies Record<string, Partial<Record<LanguageCode, string>> & { 'en-IN': string }>;

export type StringKey = keyof typeof STRINGS;

export function t(key: StringKey, lang: LanguageCode): string {
  const table = STRINGS[key] as Partial<Record<LanguageCode, string>> & { 'en-IN': string };
  return table[lang] ?? table['en-IN'];
}
