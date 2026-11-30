import type { AppContext } from '../context';
import type { ReasoningStatus, VoiceStatus } from '../../../shared/types';
import { SAM_COMMAND_SCHEMA, validateModelCommand } from '../sam/interpret';

/** A tiny, fixed request that reveals nothing about the business. */
const PROBE = {
  system: 'You are SAM in a shop app. Map the request to exactly one tool.',
  user: JSON.stringify({ request: 'take me to inventory', page: '/', role: 'owner', categories: [], colours: [], sources: [] }),
  schemaName: 'sam_command',
  schema: SAM_COMMAND_SCHEMA,
};

/**
 * Makes small real requests to every configured provider and records the outcomes,
 * so status pages show genuine health instead of "configured".
 */
export async function verifyProviders(ctx: AppContext): Promise<{ voice: VoiceStatus; reasoning: ReasoningStatus }> {
  const [voice, reasoning] = await Promise.all([
    ctx.voice.verify(),
    ctx.reasoning.verify(PROBE, (raw) => validateModelCommand(raw, [])),
  ]);
  return { voice, reasoning: reasoning as ReasoningStatus };
}

export function summarise(s: { voice: VoiceStatus; reasoning: ReasoningStatus }): string[] {
  const line = (name: string, health: string, err?: string) => `${name}: ${health}${err ? ` (${err})` : ''}`;
  const lastErr = Object.values(s.voice.sarvamLastCalls).find((c) => c && !c.ok)?.error;
  return [
    line('Sarvam', s.voice.health, lastErr),
    line(`Gemini ${s.reasoning.gemini.model ?? ''}`.trim(), s.reasoning.gemini.health, s.reasoning.gemini.lastCall?.error),
    line(`Groq ${s.reasoning.groq.model ?? ''}`.trim(), s.reasoning.groq.health, s.reasoning.groq.lastCall?.error),
  ];
}
