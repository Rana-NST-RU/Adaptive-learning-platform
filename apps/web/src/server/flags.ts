// Runtime feature flags (Step 56). An admin sets them in the console; they only
// narrow what the server's environment allows (keys and env settings stay the
// source of what is possible). Read with a short cache, since every agent run
// and page that offers AI features checks them.

import 'server-only';
import { db, schema } from './db';
import type { ProviderName } from './agents/providers/types';

export const FLAG_OPTIONS = {
  agents: ['on', 'off'],
  provider: ['auto', 'groq', 'anthropic'],
  web_search: ['on', 'off'],
  reminders: ['on', 'off'],
} as const;

export type FlagKey = keyof typeof FLAG_OPTIONS;
export type Flags = { [K in FlagKey]: (typeof FLAG_OPTIONS)[K][number] };

export const FLAG_DEFAULTS: Flags = { agents: 'on', provider: 'auto', web_search: 'on', reminders: 'on' };

const TTL_MS = 5_000;
let cache: { at: number; flags: Flags } | null = null;

export function isFlagValue<K extends FlagKey>(key: K, value: string): value is Flags[K] {
  return (FLAG_OPTIONS[key] as readonly string[]).includes(value);
}

export async function currentFlags(now = Date.now()): Promise<Flags> {
  if (cache && now - cache.at < TTL_MS) return cache.flags;
  const rows = await db.select().from(schema.featureFlags);
  const flags: Flags = { ...FLAG_DEFAULTS };
  for (const r of rows) if (isFlagValue(r.key, r.value)) (flags as Record<FlagKey, string>)[r.key] = r.value;
  cache = { at: now, flags };
  return flags;
}

/** Forget the cached flags (after a change, and in tests). */
export function clearFlagCache() {
  cache = null;
}

/** The agent gate's view of the flags: agents on or off, and the one provider allowed (null: any). */
export function agentFlags(f: Flags): { agents: boolean; provider: ProviderName | null } {
  return { agents: f.agents === 'on', provider: f.provider === 'auto' ? null : f.provider };
}
