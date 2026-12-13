// ─────────────────────────────────────────────────────────────────────────────
// LLM layer: the three call shapes agents use (structured output, tool loop,
// streaming tool loop), dispatched to the provider chosen for the run
// (providers/index.ts: Groq or Anthropic, by configuration). No database
// access, so the eval harness (evals/) can run agents without Postgres.
// Tracing, budgets and persistence live in runtime.ts, which re-exports this.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import type { z } from 'zod';
import { getProvider, modelFor as providerModelFor, providerNameFor } from './providers';
import { AgentError, type AgentName, type ProviderName, type RunContext, type StreamHooks, type StreamingToolAgentOpts, type StructuredOpts, type ToolAgentOpts } from './providers/types';

export * from './providers/types';
export { availableProviders, providerNameFor } from './providers';

/** Runtime switches from the admin console (server/flags.ts); evals pass none. */
export interface AgentGate {
  agents: boolean;
  provider: ProviderName | null;
}

/** Agents run only when some LLM provider is configured (and, with a gate, the admin hasn't switched them off). */
export function agentsEnabled(gate?: AgentGate): boolean {
  if (gate && !gate.agents) return false;
  try {
    return providerNameFor('default', gate?.provider ?? null) !== null;
  } catch {
    return false; // ALP_PROVIDER names an unknown provider
  }
}

/** Provider + model for an agent. Throws when no provider is available (callers check agentsEnabled first). */
export function resolveAgent(agent: AgentName | string, only: ProviderName | null = null): { provider: ProviderName; model: string } {
  const provider = providerNameFor(agent, only);
  if (!provider) throw new AgentError(`No LLM provider available for ${agent}: set GROQ_API_KEY or ANTHROPIC_API_KEY`);
  return { provider, model: providerModelFor(agent, provider) };
}

export function modelFor(agent: AgentName): string {
  return resolveAgent(agent).model;
}

export function structured<S extends z.ZodType>(run: RunContext, opts: StructuredOpts<S>): Promise<z.infer<S>> {
  return getProvider(run.provider).structured(run, opts);
}

export function toolAgent(run: RunContext, opts: ToolAgentOpts): Promise<string> {
  return getProvider(run.provider).toolAgent(run, opts);
}

export function streamingToolAgent(run: RunContext, opts: StreamingToolAgentOpts, hooks: StreamHooks) {
  return getProvider(run.provider).streamingToolAgent(run, opts, hooks);
}

/** Wrap a tool's run() so every call is traced on the agent run. */
export function traced<I, O>(run: RunContext, name: string, fn: (input: I) => Promise<O>) {
  return async (input: I) => {
    try {
      const out = await fn(input);
      run.recordTool(name, input, true);
      return out;
    } catch (e) {
      run.recordTool(name, input, false);
      throw e;
    }
  };
}

/** Whether the run's provider can search the web itself (Claude's server-side tool). */
export function hasNativeWebSearch(run: RunContext): boolean {
  return getProvider(run.provider).nativeWebSearch;
}
