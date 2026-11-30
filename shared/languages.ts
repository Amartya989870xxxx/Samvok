/**
 * Languages Samvok can select. Codes follow Sarvam's BCP-47 style codes.
 * `browserTag` is the tag passed to the Web Speech API (Odia differs).
 */
export const LANGUAGES = [
  { code: 'en-IN', name: 'English', nativeName: 'English', browserTag: 'en-IN', script: 'Latin' },
  { code: 'hi-IN', name: 'Hindi', nativeName: 'हिन्दी', browserTag: 'hi-IN', script: 'Devanagari' },
  { code: 'ta-IN', name: 'Tamil', nativeName: 'தமிழ்', browserTag: 'ta-IN', script: 'Tamil' },
  { code: 'bn-IN', name: 'Bengali', nativeName: 'বাংলা', browserTag: 'bn-IN', script: 'Bengali' },
  { code: 'te-IN', name: 'Telugu', nativeName: 'తెలుగు', browserTag: 'te-IN', script: 'Telugu' },
  { code: 'kn-IN', name: 'Kannada', nativeName: 'ಕನ್ನಡ', browserTag: 'kn-IN', script: 'Kannada' },
  { code: 'mr-IN', name: 'Marathi', nativeName: 'मराठी', browserTag: 'mr-IN', script: 'Devanagari' },
  { code: 'gu-IN', name: 'Gujarati', nativeName: 'ગુજરાતી', browserTag: 'gu-IN', script: 'Gujarati' },
  { code: 'pa-IN', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', browserTag: 'pa-IN', script: 'Gurmukhi' },
  { code: 'ml-IN', name: 'Malayalam', nativeName: 'മലയാളം', browserTag: 'ml-IN', script: 'Malayalam' },
  { code: 'od-IN', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', browserTag: 'or-IN', script: 'Odia' },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]['code'];
export type Language = (typeof LANGUAGES)[number];

export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code) as [LanguageCode, ...LanguageCode[]];

export function isLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === 'string' && (LANGUAGE_CODES as readonly string[]).includes(value);
}

export function getLanguage(code: LanguageCode): Language {
  return LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];
}

/** Unicode block ranges used for script-based language identification. */
const SCRIPT_RANGES: { script: string; from: number; to: number }[] = [
  { script: 'Devanagari', from: 0x0900, to: 0x097f },
  { script: 'Bengali', from: 0x0980, to: 0x09ff },
  { script: 'Gurmukhi', from: 0x0a00, to: 0x0a7f },
  { script: 'Gujarati', from: 0x0a80, to: 0x0aff },
  { script: 'Odia', from: 0x0b00, to: 0x0b7f },
  { script: 'Tamil', from: 0x0b80, to: 0x0bff },
  { script: 'Telugu', from: 0x0c00, to: 0x0c7f },
  { script: 'Kannada', from: 0x0c80, to: 0x0cff },
  { script: 'Malayalam', from: 0x0d00, to: 0x0d7f },
];

export interface LanguageGuess {
  /** Candidate languages written in the detected script. */
  candidates: LanguageCode[];
  script: string | null;
  /** Share of letters that belong to the dominant script (0–1). */
  confidence: number;
}

/**
 * Deterministic, script-based language identification. This cannot separate
 * languages that share a script (e.g. Hindi and Marathi both use Devanagari),
 * so it returns every candidate rather than pretending to know.
 */
export function identifyLanguageByScript(text: string): LanguageGuess {
  const counts = new Map<string, number>();
  let letters = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    let script: string | null = null;
    if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) script = 'Latin';
    else {
      const range = SCRIPT_RANGES.find((r) => cp >= r.from && cp <= r.to);
      if (range) script = range.script;
    }
    if (script) {
      letters++;
      counts.set(script, (counts.get(script) ?? 0) + 1);
    }
  }
  if (letters === 0) return { candidates: [], script: null, confidence: 0 };
  const [script, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
  return {
    script,
    confidence: n / letters,
    candidates: LANGUAGES.filter((l) => l.script === script).map((l) => l.code),
  };
}
