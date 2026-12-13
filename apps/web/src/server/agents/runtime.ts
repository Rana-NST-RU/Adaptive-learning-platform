// ─────────────────────────────────────────────────────────────────────────────
// Agent runtime: tracing into agent_runs and per-learner daily token budgets,
// on top of the database-free LLM layer in llm.ts (re-exported here, so agents
// keep importing from './runtime'). See docs/ARCHITECTURE.md §7.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, eq, gte, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { agentFlags, currentFlags } from '../flags';
import { agentsEnabled, BudgetExceededError, resolveAgent, type AgentName, type RunContext } from './llm';

export * from './llm';

/** Tokens used since the server's midnight, by one user or (no user) by everyone. */
export async function tokensUsedToday(userId?: string): Promise<number> {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${schema.agentRuns.inputTokens} + ${schema.agentRuns.outputTokens}), 0)::int` })
    .from(schema.agentRuns)
    .where(and(userId ? eq(schema.agentRuns.userId, userId) : undefined, gte(schema.agentRuns.createdAt, since)));
  return row?.total ?? 0;
}

/** Daily token budget for the whole server (env `ALP_GLOBAL_DAILY_TOKEN_BUDGET`; unset means none). Step 56. */
export function globalDailyBudget(): number | null {
  const v = Number(process.env.ALP_GLOBAL_DAILY_TOKEN_BUDGET);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** The most of the server-wide budget one person may use in a day (env `ALP_USER_BUDGET_SHARE`, default a quarter). Phase J. */
export function userBudgetShare(): number {
  const v = Number(process.env.ALP_USER_BUDGET_SHARE);
  return Number.isFinite(v) && v > 0 && v <= 1 ? v : 0.25;
}

/**
 * Per-user daily token budget: `ALP_DAILY_TOKEN_BUDGET`, and never more than
 * the user's share of the server-wide budget, so one heavy user can't use it
 * up for everyone (Phase J).
 */
export function userDailyBudget(): number {
  const own = Number(process.env.ALP_DAILY_TOKEN_BUDGET ?? 400_000);
  const global = globalDailyBudget();
  return global === null ? own : Math.min(own, Math.floor(global * userBudgetShare()));
}

export type Allowance = { used: number; budget: number; exhausted: 'user' | 'global' | null };

/** Where a user stands against today's budgets, for in-app messages and up-front refusals. */
export async function aiAllowance(userId: string): Promise<Allowance> {
  const [used, global] = await Promise.all([tokensUsedToday(userId), globalDailyBudget() === null ? Promise.resolve(0) : tokensUsedToday()]);
  const budget = userDailyBudget();
  const cap = globalDailyBudget();
  return { used, budget, exhausted: cap !== null && global >= cap ? 'global' : used >= budget ? 'user' : null };
}

/** Whether agents can run now: a provider is configured and the admin's flags allow it. */
export async function agentsOn(): Promise<boolean> {
  return agentsEnabled(agentFlags(await currentFlags()));
}

/**
 * Trace one agent run. `fn` returns the output plus a learner-facing summary
 * line for the activity feed.
 */
export async function withAgentRun<T>(
  meta: { agent: AgentName; trigger: string; userId?: string | null; input: unknown },
  fn: (run: RunContext) => Promise<{ output: T; summary?: string }>,
): Promise<T> {
  const userId = meta.userId ?? null;
  const flags = await currentFlags();
  const gate = agentFlags(flags);
  // Switched off in the console: treated like a spent budget, so callers fall back to the question bank.
  if (!agentsEnabled(gate)) {
    await db.insert(schema.agentRuns).values({
      userId, agent: meta.agent, trigger: meta.trigger, status: 'skipped', input: meta.input,
      summary: 'AI assistants are switched off; using the existing question bank.',
    });
    throw new BudgetExceededError(`Agents are switched off (${gate.agents ? `provider limited to ${gate.provider}` : 'agents flag off'})`);
  }
  const { provider, model } = resolveAgent(meta.agent, gate.provider);

  const skip = async (summary: string, why: string) => {
    await db.insert(schema.agentRuns).values({ userId, agent: meta.agent, trigger: meta.trigger, status: 'skipped', model, input: meta.input, summary });
    throw new BudgetExceededError(why);
  };
  const global = globalDailyBudget();
  if (global !== null && (await tokensUsedToday()) >= global) await skip('Daily AI budget reached; using the existing question bank.', 'Global daily token budget reached');
  if (userId && (await tokensUsedToday(userId)) >= userDailyBudget())
    await skip('Daily AI budget reached; using the existing question bank.', `Daily token budget reached for ${userId}`);

  const [row] = await db
    .insert(schema.agentRuns)
    .values({ userId, agent: meta.agent, trigger: meta.trigger, status: 'running', model, input: meta.input })
    .returning({ id: schema.agentRuns.id });
  const started = Date.now();
  let inputTokens = 0;
  let outputTokens = 0;
  const toolCalls: Array<{ name: string; input: unknown; ok: boolean }> = [];

  const ctx: RunContext = {
    id: row!.id,
    agent: meta.agent,
    provider,
    model,
    recordUsage(u) {
      if (!u) return;
      inputTokens += u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      outputTokens += u.output_tokens;
    },
    recordTool(name, input, ok) {
      toolCalls.push({ name, input, ok });
    },
    webSearch: flags.web_search === 'on',
  };

  try {
    const { output, summary } = await fn(ctx);
    await db
      .update(schema.agentRuns)
      .set({ status: 'succeeded', output: output as unknown, summary, toolCalls, inputTokens, outputTokens, latencyMs: Date.now() - started })
      .where(eq(schema.agentRuns.id, ctx.id));
    return output;
  } catch (e) {
    await db
      .update(schema.agentRuns)
      .set({ status: 'failed', error: String((e as Error).message).slice(0, 4000), toolCalls, inputTokens, outputTokens, latencyMs: Date.now() - started })
      .where(eq(schema.agentRuns.id, ctx.id));
    throw e;
  }
}
