// ─────────────────────────────────────────────────────────────────────────────
// Provider registry (Factory + Strategy). Picks the LLM provider and model for
// each agent from configuration, so the platform adapts to whichever keys are
// present:
//
//   provider  ALP_PROVIDER_<AGENT>  →  ALP_PROVIDER  →  first available in
//             PREFERENCE (Groq, then Anthropic). Available = its key is set.
//   model     Anthropic: ALP_MODEL_<AGENT> → ALP_MODEL → claude-opus-5-5
//             Groq:      GROQ_MODEL_<AGENT> → GROQ_MODEL → openai/gpt-oss-120b
//
// With no provider available, agents are off and the app runs on the seeded
// question bank. Adding a provider = implement LlmProvider and register it.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { anthropicProvider } from './anthropic';
import { groqProvider } from './groq';
import type { LlmProvider, ProviderName } from './types';

const REGISTRY: Record<ProviderName, { provider: LlmProvider; available: () => boolean; modelEnv: string }> = {
  groq: { provider: groqProvider, available: () => Boolean(process.env.GROQ_API_KEY), modelEnv: 'GROQ_MODEL' },
  anthropic: {
    provider: anthropicProvider,
    // ALP_AGENTS=on: credentials come from elsewhere (e.g. `ant auth login`).
    available: () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ALP_AGENTS === 'on'),
    modelEnv: 'ALP_MODEL',
  },
};

/** Order used when no provider is configured explicitly. */
export const PREFERENCE: ProviderName[] = ['groq', 'anthropic'];

const isProvider = (x: string | undefined): x is ProviderName => !!x && x in REGISTRY;

export function availableProviders(): ProviderName[] {
  return PREFERENCE.filter((p) => REGISTRY[p].available());
}

/**
 * The provider for an agent (or eval role), or null when none is available.
 * `only` (the admin's provider flag, Step 56) narrows the choice to one provider.
 */
export function providerNameFor(agent: string, only: ProviderName | null = null): ProviderName | null {
  const explicit = process.env[`ALP_PROVIDER_${agent.toUpperCase()}`] ?? process.env.ALP_PROVIDER;
  if (explicit) {
    if (!isProvider(explicit)) throw new Error(`Unknown LLM provider "${explicit}" (use ${Object.keys(REGISTRY).join(' or ')})`);
    return REGISTRY[explicit].available() && (!only || only === explicit) ? explicit : null;
  }
  return availableProviders().find((p) => !only || p === only) ?? null;
}

export function getProvider(name: ProviderName): LlmProvider {
  return REGISTRY[name].provider;
}

export function modelFor(agent: string, provider: ProviderName): string {
  const env = REGISTRY[provider].modelEnv;
  return process.env[`${env}_${agent.toUpperCase()}`] ?? process.env[env] ?? REGISTRY[provider].provider.defaultModel();
}
