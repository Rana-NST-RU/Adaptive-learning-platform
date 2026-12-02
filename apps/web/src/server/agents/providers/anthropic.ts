// ─────────────────────────────────────────────────────────────────────────────
// Anthropic (Claude) provider: the official SDK's structured outputs, tool
// runner (server-side threads), streaming, prompt caching, effort, refusal
// fallback, and Claude's server-side web search.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { AgentError, type LlmProvider } from './types';

let client: Anthropic | null = null;
function claude(): Anthropic {
  client ??= new Anthropic({ maxRetries: 3, timeout: 180_000 });
  return client;
}

/** Server-side refusal fallback: routes a declined request to a fallback model. */
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const };

function checkStop(stop: string | null | undefined, agent: string) {
  if (stop === 'refusal') throw new AgentError(`${agent}: request declined by the model`);
  if (stop === 'max_tokens') throw new AgentError(`${agent}: output truncated (max_tokens)`);
}

export const anthropicProvider: LlmProvider = {
  name: 'anthropic',
  nativeWebSearch: true,

  defaultModel: () => 'claude-opus-5-5',

  async structured(run, opts) {
    const res = await claude().beta.messages.parse({
      model: run.model,
      max_tokens: opts.maxTokens ?? 16_000,
      system: [{ type: 'text', text: opts.system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: opts.prompt }],
      output_config: { effort: opts.effort, format: betaZodOutputFormat(opts.schema) },
      ...FALLBACK,
    });
    run.recordUsage(res.usage);
    checkStop(res.stop_reason, run.agent);
    if (res.parsed_output == null) throw new AgentError(`${run.agent}: response did not match the schema`);
    return res.parsed_output;
  },

  async toolAgent(run, opts) {
    const runner = claude().beta.messages.toolRunner({
      model: run.model,
      max_tokens: opts.maxTokens ?? 16_000,
      system: [{ type: 'text', text: opts.system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: opts.prompt }],
      tools: [
        ...opts.tools,
        ...(opts.nativeWebSearch ? [{ type: 'web_search_20260209' as const, name: 'web_search' as const, max_uses: opts.nativeWebSearch.maxUses }] : []),
      ],
      output_config: { effort: opts.effort },
      max_iterations: opts.maxIterations,
      ...FALLBACK,
    });
    let finalText = '';
    for await (const message of runner) {
      run.recordUsage(message.usage);
      if (message.stop_reason === 'refusal') throw new AgentError(`${run.agent}: request declined by the model`);
      const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
      if (text) finalText = text;
    }
    return finalText;
  },

  async streamingToolAgent(run, opts, hooks) {
    const runner = claude().beta.messages.toolRunner({
      model: run.model,
      max_tokens: opts.maxTokens ?? 4_000,
      system: opts.system.map((p) => ({ type: 'text' as const, text: p.text, ...(p.cache ? { cache_control: { type: 'ephemeral' as const } } : {}) })),
      messages: opts.messages.map((m) => ({ role: m.role, content: m.content })),
      tools: opts.tools,
      output_config: { effort: opts.effort },
      max_iterations: opts.maxIterations,
      stream: true,
      ...FALLBACK,
    });

    let all = '';
    let stoppedBy: string | null = null;
    for await (const stream of runner) {
      let turn = '';
      stream.on('text', (delta) => {
        if (stoppedBy) return;
        const reason = hooks.guard?.(turn + delta) ?? null;
        if (reason) {
          stoppedBy = reason;
          stream.abort();
          return;
        }
        turn += delta;
        all += delta;
        hooks.onText(delta);
      });
      try {
        const message = await stream.finalMessage();
        run.recordUsage(message.usage);
        if (message.stop_reason === 'refusal') throw new AgentError(`${run.agent}: request declined by the model`);
      } catch (e) {
        if (stoppedBy) break; // our own abort
        throw e;
      }
      if (stoppedBy) break;
    }
    return { text: all, stoppedBy };
  },
};
