/**
 * External reasoning providers (Gemini primary, Groq fallback), called with plain
 * fetch and asked for JSON that matches a schema. They only *interpret* requests:
 * every result is validated by the caller, and no business action is ever taken
 * on a model's say-so. Keys stay on the server.
 *
 * Request formats follow the official docs:
 *   Gemini: POST {base}/v1beta/models/{model}:generateContent, header x-goog-api-key,
 *           generationConfig.responseMimeType=application/json + responseJsonSchema.
 *   Groq:   POST {base}/chat/completions (OpenAI-compatible), Bearer auth,
 *           response_format json_schema (strict) on models that support it, else json_object.
 */

export type ProviderName = 'gemini' | 'groq';

export class ReasoningError extends Error {
  constructor(readonly provider: ProviderName, message: string, readonly retryable: boolean, readonly status?: number) {
    super(message);
    this.name = 'ReasoningError';
  }
}

export interface StructuredRequest {
  system: string;
  user: string;
  schemaName: string;
  /** JSON Schema: every property required, additionalProperties false (valid for Gemini and Groq strict mode). */
  schema: Record<string, unknown>;
}

export interface ReasoningProvider {
  readonly name: ProviderName;
  readonly model: string | null;
  isConfigured(): boolean;
  generate(req: StructuredRequest): Promise<unknown>;
}

interface ProviderOptions { apiKey: string | null; model: string | null; baseUrl: string; timeoutMs: number; fetchImpl?: typeof fetch }

/** Rate limits, temporary server errors: worth trying the fallback provider. Bad requests, bad keys, billing: not. */
const GEMINI_RETRYABLE = new Set([429, 500, 502, 503, 504]);
const GROQ_RETRYABLE = new Set([429, 498, 500, 502, 503, 504]);
/** Groq models documented as supporting strict json_schema output. */
const GROQ_STRICT_MODELS = new Set(['openai/gpt-oss-20b', 'openai/gpt-oss-120b']);

/** Removes a secret from any text that might be shown or logged. */
export function redact(text: string, secret: string | null | undefined): string {
  return secret && secret.length >= 6 ? text.split(secret).join('[redacted]') : text;
}

async function post(provider: ProviderName, opts: ProviderOptions, url: string, headers: Record<string, string>, body: unknown, retryable: Set<number>): Promise<unknown> {
  let res: Response;
  try {
    res = await (opts.fetchImpl ?? fetch)(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(opts.timeoutMs) });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new ReasoningError(provider, timedOut ? 'request timed out' : 'could not be reached', true);
  }
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const message = (json as { error?: { message?: string } } | null)?.error?.message ?? `HTTP ${res.status}`;
    throw new ReasoningError(provider, redact(`HTTP ${res.status}: ${message.slice(0, 200)}`, opts.apiKey), retryable.has(res.status), res.status);
  }
  return json;
}

function parseJson(provider: ProviderName, text: string | undefined | null): unknown {
  if (!text) throw new ReasoningError(provider, 'returned no content', false);
  try { return JSON.parse(text); } catch { throw new ReasoningError(provider, 'returned text that is not valid JSON', false); }
}

export class GeminiProvider implements ReasoningProvider {
  readonly name = 'gemini' as const;
  constructor(private readonly opts: ProviderOptions) {}
  get model() { return this.opts.model; }
  isConfigured() { return !!this.opts.apiKey && !!this.opts.model; }

  async generate(req: StructuredRequest): Promise<unknown> {
    if (!this.isConfigured()) throw new ReasoningError('gemini', 'not configured', false);
    const url = `${this.opts.baseUrl}/v1beta/models/${encodeURIComponent(this.opts.model!)}:generateContent`;
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts: [{ text: req.user }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: req.schema },
    };
    const json = await post('gemini', this.opts, url, { 'x-goog-api-key': this.opts.apiKey! }, body, GEMINI_RETRYABLE) as {
      promptFeedback?: { blockReason?: string };
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    };
    if (json?.promptFeedback?.blockReason) throw new ReasoningError('gemini', `prompt blocked (${json.promptFeedback.blockReason})`, false);
    const candidate = json?.candidates?.[0];
    const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('');
    if (!text) throw new ReasoningError('gemini', `returned no content (finishReason ${candidate?.finishReason ?? 'unknown'})`, false);
    return parseJson('gemini', text);
  }
}

export class GroqProvider implements ReasoningProvider {
  readonly name = 'groq' as const;
  constructor(private readonly opts: ProviderOptions) {}
  get model() { return this.opts.model; }
  isConfigured() { return !!this.opts.apiKey && !!this.opts.model; }

  async generate(req: StructuredRequest): Promise<unknown> {
    if (!this.isConfigured()) throw new ReasoningError('groq', 'not configured', false);
    const strict = GROQ_STRICT_MODELS.has(this.opts.model!);
    const body = {
      model: this.opts.model,
      temperature: 0,
      messages: [
        { role: 'system', content: `${req.system}\nRespond with one JSON object only, matching this JSON schema: ${JSON.stringify(req.schema)}` },
        { role: 'user', content: req.user },
      ],
      response_format: strict
        ? { type: 'json_schema', json_schema: { name: req.schemaName, strict: true, schema: req.schema } }
        : { type: 'json_object' },
    };
    const json = await post('groq', this.opts, `${this.opts.baseUrl}/chat/completions`, { authorization: `Bearer ${this.opts.apiKey}` }, body, GROQ_RETRYABLE) as {
      choices?: { message?: { content?: string } }[];
    };
    return parseJson('groq', json?.choices?.[0]?.message?.content);
  }
}
