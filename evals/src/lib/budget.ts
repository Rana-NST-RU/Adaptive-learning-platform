// Spend control for LLM eval suites (docs/EVALS.md §9: "hard spend cap").
// A RunContext stand-in records token usage per call; once the estimated
// spend reaches EVAL_MAX_USD the next check throws and the suite stops,
// reporting what it measured so far.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import type { AgentName, RunContext, Usage } from '../../../apps/web/src/server/agents/llm';
import { agentsEnabled, resolveAgent } from '../../../apps/web/src/server/agents/llm';
import { BudgetExceededError } from '../../../apps/web/src/server/agents/providers/types';

/**
 * USD per million tokens. Anthropic first-party rates (cache writes billed at
 * 1.25× input); Groq rates from console.groq.com/docs/models (no caching).
 */
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
  'openai/gpt-oss-120b': { input: 0.33, output: 0.71, cacheRead: 0.33 },
  'openai/gpt-oss-20b': { input: 0.17, output: 0.36, cacheRead: 0.17 },
};

export class BudgetStop extends Error {}

/**
 * True for anything that should end a suite early rather than count as a
 * failed case: this suite's own spend cap, or the provider's quota running out
 * (Groq's tokens/requests per day surface as BudgetExceededError).
 */
export function isBudgetStop(e: unknown): e is Error {
  return e instanceof BudgetStop || e instanceof BudgetExceededError;
}

export class Spend {
  usd = 0;
  calls = 0;
  inputTokens = 0;
  outputTokens = 0;
  readonly max: number;
  private unknownModels = new Set<string>();

  constructor(max = Number(process.env.EVAL_MAX_USD ?? 2)) {
    this.max = max;
  }

  add(model: string, u: Usage) {
    const p = PRICES[model];
    if (!p) {
      // Unknown model: price as Opus so the cap errs on the safe side.
      this.unknownModels.add(model);
    }
    const price = p ?? PRICES['claude-opus-5-5']!;
    const cacheRead = u.cache_read_input_tokens ?? 0;
    const cacheWrite = u.cache_creation_input_tokens ?? 0;
    this.usd +=
      (u.input_tokens * price.input + cacheWrite * price.input * 1.25 + cacheRead * price.cacheRead + u.output_tokens * price.output) / 1e6;
    this.calls++;
    this.inputTokens += u.input_tokens + cacheRead + cacheWrite;
    this.outputTokens += u.output_tokens;
  }

  /** Call between cases: stops the suite once the cap is reached. */
  check() {
    if (this.usd >= this.max) throw new BudgetStop(`EVAL_MAX_USD=${this.max} reached ($${this.usd.toFixed(3)} spent)`);
  }

  notes(): string[] {
    return this.unknownModels.size ? [`No price for ${[...this.unknownModels].join(', ')}; priced as claude-opus-5-5.`] : [];
  }
}

/** Eval-only roles: the simulated learner and the LLM judge. */
export type EvalRole = 'persona' | 'judge';

/**
 * A RunContext for evals: same interface agents expect, no database. Provider
 * and model resolve like production (ALP_PROVIDER…, GROQ_MODEL…, ALP_MODEL…);
 * personas and judges also take EVAL_MODEL_PERSONA / EVAL_MODEL_JUDGE.
 */
export function evalRun(agent: AgentName | EvalRole, spend: Spend): RunContext & { tools: Array<{ name: string; ok: boolean }> } {
  const resolved = resolveAgent(agent);
  const provider = resolved.provider;
  const model = (agent === 'persona' || agent === 'judge' ? process.env[`EVAL_MODEL_${agent.toUpperCase()}`] : undefined) ?? resolved.model;
  const tools: Array<{ name: string; ok: boolean }> = [];
  return {
    id: `eval-${agent}-${spend.calls}`,
    // Personas and judges are not production agents; the label only appears in errors.
    agent: agent as AgentName,
    provider,
    model,
    tools,
    recordUsage(u) {
      if (u) spend.add(model, u);
    },
    recordTool(name, _input, ok) {
      tools.push({ name, ok });
    },
  };
}

/** LLM suites need a provider key (also read from the repo .env and apps/web/.env.local); without one they skip cleanly (exit 0). */
export function requireCredential(suite: string) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  loadEnv({ path: path.join(root, 'apps/web/.env.local'), quiet: true });
  loadEnv({ path: path.join(root, '.env'), quiet: true });
  if (!agentsEnabled()) {
    console.log(`[${suite}] skipped: no LLM provider key (GROQ_API_KEY or ANTHROPIC_API_KEY). This suite is capped by EVAL_MAX_USD.`);
    process.exit(0);
  }
}
