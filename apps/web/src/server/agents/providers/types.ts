// ─────────────────────────────────────────────────────────────────────────────
// LLM provider contract (Strategy pattern). Agents never talk to a vendor SDK
// directly: they call structured / toolAgent / streamingToolAgent in llm.ts,
// which dispatch to the provider chosen for that agent (providers/index.ts).
//
// Tools are written once with the Anthropic SDK's betaZodTool helper: the
// resulting object (name, description, JSON-schema input_schema, parse, run)
// is the common tool format. The Anthropic provider passes it to its tool
// runner as is; other providers adapt it (e.g. to OpenAI-style functions).
// ─────────────────────────────────────────────────────────────────────────────

import type { BetaRunnableTool } from '@anthropic-ai/sdk/lib/tools/BetaRunnableTool';
import type { z } from 'zod';

export type ProviderName = 'anthropic' | 'groq';
export type AgentName = 'author' | 'verifier' | 'director' | 'tutor' | 'diagnostician' | 'architect' | 'coach' | 'librarian';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** A tool the agent can call, built with betaZodTool (see the header). */
export type AgentTool = BetaRunnableTool<any>;

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export interface RunContext {
  id: string;
  agent: AgentName;
  provider: ProviderName;
  model: string;
  recordUsage(u: Usage | null | undefined): void;
  recordTool(name: string, input: unknown, ok: boolean): void;
  /** False when an admin switched web search off (Step 56); unset in evals. */
  webSearch?: boolean;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** A system prompt part. `cache` marks a stable prefix (prompt caching where the provider supports it). */
export interface SystemPart {
  text: string;
  cache?: boolean;
}

export interface StructuredOpts<S extends z.ZodType> {
  system: string;
  prompt: string;
  schema: S;
  effort: Effort;
  maxTokens?: number;
}

export interface ToolAgentOpts {
  system: string;
  prompt: string;
  tools: AgentTool[];
  /** Use the provider's own server-side web search (only when the provider has one). */
  nativeWebSearch?: { maxUses: number };
  /**
   * Checked after each round of tool calls: true ends the loop without asking
   * the model for a closing reply (e.g. once a submission is accepted). Groq
   * honours it, where every extra round trip resends the whole history against
   * an 8K tokens-per-minute cap; Claude's tool runner ends on its own.
   */
  stopWhen?: () => boolean;
  effort: Effort;
  maxIterations: number;
  maxTokens?: number;
}

export interface StreamingToolAgentOpts {
  system: SystemPart[];
  messages: ChatTurn[];
  tools: AgentTool[];
  effort: Effort;
  maxIterations: number;
  maxTokens?: number;
}

export interface StreamHooks {
  onText: (delta: string) => void;
  /** Sees the accumulated text of the current turn; a returned reason aborts the stream. */
  guard?: (turnText: string) => string | null;
}

export interface LlmProvider {
  readonly name: ProviderName;
  /** Whether this provider can run a server-side web search itself. */
  readonly nativeWebSearch: boolean;
  defaultModel(): string;
  structured<S extends z.ZodType>(run: RunContext, opts: StructuredOpts<S>): Promise<z.infer<S>>;
  toolAgent(run: RunContext, opts: ToolAgentOpts): Promise<string>;
  streamingToolAgent(run: RunContext, opts: StreamingToolAgentOpts, hooks: StreamHooks): Promise<{ text: string; stoppedBy: string | null }>;
}

export class AgentError extends Error {}
export class BudgetExceededError extends AgentError {}
