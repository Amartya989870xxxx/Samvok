import path from 'node:path';

export interface AppConfig {
  port: number;
  nodeEnv: string;
  databasePath: string;
  ownerPin: string;
  /** True when OWNER_PIN was not set and the documented demo PIN is in use. */
  usingDemoPin: boolean;
  staffSessionHours: number;
  sarvam: {
    apiKey: string | null;
    baseUrl: string;
    timeoutMs: number;
  };
  reasoning: {
    gemini: { apiKey: string | null; model: string; baseUrl: string };
    groq: { apiKey: string | null; model: string | null; baseUrl: string };
    timeoutMs: number;
  };
  /** Shop's offset from UTC in minutes, used for "today" (India: 330). */
  storeUtcOffsetMinutes: number;
  maxRecordingSeconds: number;
  clientDistPath: string;
  /** Run small real provider checks when the server starts (PROVIDER_STARTUP_CHECK=false to skip). */
  providerStartupCheck: boolean;
  /** TEST FIXTURE ONLY: enables the scripted phrasebook translator. Never read from the environment. */
  testPhrasebook: boolean;
  /** Owner sessions are shorter than shopkeeper sessions. */
  ownerSessionHours: number;
}

const secret = (name: string): string | null => {
  const v = process.env[name]?.trim();
  return v && !/^your[-_]/i.test(v) ? v : null;
};

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Reads configuration from the environment with safe, non-secret development defaults. */
export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const pin = process.env.OWNER_PIN?.trim();
  const sarvamKey = process.env.SARVAM_API_KEY?.trim();
  const base: AppConfig = {
    port: intFromEnv('PORT', 3000),
    nodeEnv: process.env.NODE_ENV ?? 'development',
    databasePath: process.env.DATABASE_PATH ?? path.resolve(process.cwd(), 'data', 'samvok.db'),
    ownerPin: pin && /^\d{4,8}$/.test(pin) ? pin : '2468',
    usingDemoPin: !(pin && /^\d{4,8}$/.test(pin)),
    staffSessionHours: intFromEnv('STAFF_SESSION_HOURS', 12),
    sarvam: {
      apiKey: sarvamKey && sarvamKey !== 'your-sarvam-api-key' ? sarvamKey : null,
      baseUrl: process.env.SARVAM_BASE_URL ?? 'https://api.sarvam.ai',
      timeoutMs: intFromEnv('SARVAM_TIMEOUT_MS', 20000),
    },
    reasoning: {
      gemini: { apiKey: secret('GEMINI_API_KEY'), model: process.env.GEMINI_MODEL?.trim() || 'gemini-3.8-flash', baseUrl: process.env.GEMINI_BASE_URL ?? 'https://generativelanguage.googleapis.com' },
      // No default Groq model: choose one your account can use and set GROQ_MODEL.
      groq: { apiKey: secret('GROQ_API_KEY'), model: process.env.GROQ_MODEL?.trim() || null, baseUrl: process.env.GROQ_BASE_URL ?? 'https://api.groq.com/openai/v1' },
      timeoutMs: intFromEnv('REASONING_TIMEOUT_MS', 12000),
    },
    storeUtcOffsetMinutes: Number.isFinite(Number(process.env.STORE_UTC_OFFSET_MINUTES)) && process.env.STORE_UTC_OFFSET_MINUTES ? Number(process.env.STORE_UTC_OFFSET_MINUTES) : 330,
    maxRecordingSeconds: 15,
    providerStartupCheck: process.env.PROVIDER_STARTUP_CHECK !== 'false',
    testPhrasebook: false,
    ownerSessionHours: intFromEnv('OWNER_SESSION_HOURS', 8),
    clientDistPath: process.env.CLIENT_DIST_PATH ?? path.resolve(process.cwd(), 'dist', 'client'),
  };
  return {
    ...base, ...overrides,
    sarvam: { ...base.sarvam, ...(overrides.sarvam ?? {}) },
    reasoning: {
      ...base.reasoning, ...(overrides.reasoning ?? {}),
      gemini: { ...base.reasoning.gemini, ...(overrides.reasoning?.gemini ?? {}) },
      groq: { ...base.reasoning.groq, ...(overrides.reasoning?.groq ?? {}) },
    },
  };
}
