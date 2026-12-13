// LLM prices in USD per million tokens, and which provider a model belongs to.
// No imports, so the evals' spend caps (evals/src/lib/budget.ts) and the admin
// console's cost estimates (Step 56) share one table.

export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
}

/** Anthropic first-party rates (cache writes billed at 1.25× input); Groq rates from console.groq.com/docs/models (no caching). */
export const PRICES: Record<string, ModelPrice> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
  'openai/gpt-oss-120b': { input: 0.33, output: 0.71, cacheRead: 0.33 },
  'openai/gpt-oss-20b': { input: 0.17, output: 0.36, cacheRead: 0.17 },
};

/** The provider a traced model ran on (agent_runs stores only the model). */
export function providerOfModel(model: string | null): 'anthropic' | 'groq' | null {
  if (!model) return null;
  return model.startsWith('claude') ? 'anthropic' : 'groq';
}

/**
 * Estimated cost of a run from its stored token counts. agent_runs folds cache
 * reads into input tokens, so this bills them at the full input rate: an upper
 * bound for Claude. Unknown models are priced as null.
 */
export function estimateUsd(model: string | null, inputTokens: number, outputTokens: number): number | null {
  const p = model ? PRICES[model] : undefined;
  return p ? (inputTokens * p.input + outputTokens * p.output) / 1e6 : null;
}
