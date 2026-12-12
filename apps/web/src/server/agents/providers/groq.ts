// ─────────────────────────────────────────────────────────────────────────────
// Groq provider (Adapter): Groq's OpenAI-compatible chat API over fetch.
//   structured        response_format json_schema (strict on models that
//                     support it), then Zod validation with one repair turn
//   toolAgent         our own tool loop: betaZodTool objects become function
//                     tools; arguments are validated by the tool's Zod parse
//   streamingToolAgent the same loop over SSE, with the stream guard
// Groq has no prompt caching, refusal fallback or server-side web search;
// web search comes from Tavily instead (agents/websearch.ts).
// Docs: console.groq.com/docs (models, structured-outputs, tool-use, reasoning).
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { z } from 'zod';
import { AgentError, BudgetExceededError, type AgentTool, type Effort, type LlmProvider, type RunContext } from './types';

const BASE = () => (process.env.GROQ_BASE_URL ?? 'https://api.groq.com/openai/v1').replace(/\/$/, '');
const MAX_OUTPUT = 32_768;

/** Models with constrained decoding for json_schema (strict: true). Others get best-effort JSON. */
const STRICT_JSON = /^(openai\/gpt-oss-(20b|120b)|qwen\/qwen3|meta-models\/muse-spark)/;

/** reasoning_effort per model family; omitted for models without it. */
function reasoningEffort(model: string, effort: Effort): string | undefined {
  if (model.startsWith('openai/gpt-oss')) return effort === 'low' || effort === 'medium' ? effort : 'high';
  if (model.startsWith('qwen/qwen3')) return effort === 'xhigh' || effort === 'max' ? 'high' : effort;
  if (model.startsWith('meta-models/muse-spark')) return effort === 'max' ? 'xhigh' : effort;
  return undefined;
}

// ── HTTP ────────────────────────────────────────────────────────────────────

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; name: string; content: string };

interface Completion {
  choices: Array<{ message: { content: string | null; tool_calls?: ToolCall[] }; finish_reason: string }>;
  usage?: { prompt_tokens: number; completion_tokens: number };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_ATTEMPTS = 5;
const MAX_WAIT_MS = 60_000;
/**
 * Per-minute limits (8K tokens/min for 120b on the free tier) always clear, so
 * a 429 for them is retried for up to this long rather than a fixed number of
 * times: a Verifier makes two parallel calls per item, items verify in
 * parallel, and five tries in lockstep all collided (Step 34).
 */
const PER_MINUTE_RETRY_MS = 120_000;
/** Spread retries so parallel calls that were limited together don't return together. */
const jittered = (ms: number) => ms + Math.random() * Math.min(2000, ms / 2);
/** Groq's 400 when its own output failed validation: strict-mode JSON, or a tool call's arguments (tool_use_failed). */
const GENERATION_REJECTED =
  /^Groq 400: .*(json_validate_failed|does not match the expected schema|failed to generate json|tool_use_failed|failed to parse tool call arguments|tool call validation failed)/i;
/** Resamples of one tool-loop turn after Groq rejects the model's own tool call (Step 36: a SQL course build failed on one). */
const TOOL_RESAMPLES = 2;

/**
 * Per-request token limits learned from Groq's 413s, by model. On the free
 * tier a request counts its input plus (part of) max_completion_tokens against
 * the 8K tokens-per-minute limit, so a generous max_completion_tokens alone
 * makes a tiny request "too large" (Step 34). How much of it counts has varied
 * from day to day, so the limit is learned, not hard-coded.
 */
const requestLimits = new Map<string, number>();
/** For tests: forget learned limits. */
export function resetRequestLimits() {
  requestLimits.clear();
}
/** Rough input size in tokens (about 3.5 characters per token, erring high). */
const inputEstimate = (body: Record<string, unknown>) => Math.ceil((JSON.stringify(body.messages ?? '').length + JSON.stringify(body.tools ?? '').length) / 3.5);
/** Lower max_completion_tokens so the request fits a learned limit; false when it can't be lowered further. */
function fitToLimit(body: Record<string, unknown>): boolean {
  const limit = requestLimits.get(String(body.model));
  const current = Number(body.max_completion_tokens);
  if (!limit || !Number.isFinite(current)) return false;
  const fitted = Math.max(1024, limit - inputEstimate(body) - 256);
  if (fitted >= current) return false;
  body.max_completion_tokens = fitted;
  return true;
}

/** POST with retries: 429 honours retry-after (Groq's per-minute token limits are tight), 5xx/498 back off. */
async function post(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new AgentError('GROQ_API_KEY is not set');
  const started = Date.now();
  body = { ...body };
  fitToLimit(body);
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${BASE()}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: signal ?? AbortSignal.timeout(180_000),
      });
    } catch (e) {
      if (signal?.aborted || attempt >= MAX_ATTEMPTS) throw e;
      await sleep(1000 * 2 ** (attempt - 1));
      continue;
    }
    if (res.ok) return res;
    const retryable = res.status === 429 || res.status === 498 || res.status >= 500;
    const retryAfter = Number(res.headers.get('retry-after'));
    if (res.status === 429) {
      // Daily quotas (tokens or requests per day) don't recover within a retry
      // window: fail fast as a budget stop, which the job queue treats as a
      // soft skip (the seed bank carries on), instead of hanging for minutes.
      const message = await errorMessage(res);
      if (/per day|\(TPD\)|\(RPD\)/i.test(message) || retryAfter * 1000 > MAX_WAIT_MS) {
        throw new BudgetExceededError(`Groq daily limit reached for ${String(body.model)}: ${message}`);
      }
      const wait = jittered(Math.min(MAX_WAIT_MS, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** Math.min(attempt - 1, 5)));
      if (Date.now() - started + wait > PER_MINUTE_RETRY_MS) throw new AgentError(`Groq 429: ${message}`);
      await sleep(wait);
      continue;
    }
    if (res.status === 413) {
      // "Request too large … Limit 8000, Requested 11899": learn the limit and
      // retry once with a smaller completion allowance, if that can help.
      const message = await errorMessage(res);
      const limit = Number(/Limit (\d+)/.exec(message)?.[1]);
      if (Number.isFinite(limit) && limit > 0) requestLimits.set(String(body.model), limit);
      if (attempt < MAX_ATTEMPTS && fitToLimit(body)) continue;
      throw new AgentError(`Groq 413: ${message}`);
    }
    if (!retryable || attempt >= MAX_ATTEMPTS) throw new AgentError(`Groq ${res.status}: ${await errorMessage(res)}`);
    await res.body?.cancel();
    await sleep(Math.min(MAX_WAIT_MS, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** (attempt - 1)));
  }
}

async function errorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const err = (JSON.parse(text) as { error?: { message?: string; failed_generation?: string } }).error;
    if (!err?.message) return text.slice(0, 500);
    // Groq returns what the model produced when it rejects a generation; keep a piece for diagnosis.
    return err.failed_generation ? `${err.message} [generated: ${err.failed_generation.slice(0, 400)}…]` : err.message;
  } catch {
    return text.slice(0, 500);
  }
}

function baseBody(run: RunContext, effort: Effort, maxTokens: number) {
  const re = reasoningEffort(run.model, effort);
  return { model: run.model, max_completion_tokens: Math.min(maxTokens, MAX_OUTPUT), ...(re ? { reasoning_effort: re } : {}) };
}

/**
 * After a truncated turn, retry it with less reasoning: gpt-oss spends its
 * completion allowance on reasoning first, and on the free tier that allowance
 * is cut to fit 8K tokens per request. At "high", 2 of 4 Architect graph
 * passes ran out before the tool call (Step 36). False when already "low".
 */
const LOWER: Record<string, string> = { xhigh: 'high', high: 'medium', medium: 'low' };
function lowerEffort(body: Record<string, unknown>): boolean {
  const next = LOWER[String(body.reasoning_effort)];
  if (!next) return false;
  body.reasoning_effort = next;
  return true;
}

function record(run: RunContext, usage: Completion['usage']) {
  if (usage) run.recordUsage({ input_tokens: usage.prompt_tokens, output_tokens: usage.completion_tokens });
}

// ── Schemas and tools ───────────────────────────────────────────────────────

/** Keywords strict mode may not accept; Zod re-checks them after decoding. */
const DROP = new Set(['$schema', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'pattern', 'format', 'default']);
function limitText(s: Record<string, unknown>): string {
  // z.int() adds ±MAX_SAFE_INTEGER bounds of its own: not a real limit.
  const n = (k: string) => (typeof s[k] === 'number' && Math.abs(s[k] as number) < Number.MAX_SAFE_INTEGER ? (s[k] as number) : null);
  const parts: string[] = [];
  const range = (lo: number | null, hi: number | null, unit: string) => {
    if (lo != null && hi != null) parts.push(`${lo}–${hi}${unit}`);
    else if (hi != null) parts.push(`at most ${hi}${unit}`);
    else if (lo != null) parts.push(`at least ${lo}${unit}`);
  };
  range(n('minLength'), n('maxLength'), ' characters');
  range(n('minItems'), n('maxItems'), ' items');
  range(n('minimum') ?? n('exclusiveMinimum'), n('maximum') ?? n('exclusiveMaximum'), '');
  return parts.join('; ');
}

/**
 * Replace every local `$ref` with the definition it points to and drop `$defs`.
 * The Anthropic SDK's zod helper hoists nested types into `$defs` (`__schema0`…);
 * Claude resolves them, but gpt-oss on Groq saw only the names: the Architect
 * searched the web for "__schema0" and then guessed the shape (Step 34).
 */
export function inlineRefs(schema: unknown): unknown {
  if (!schema || typeof schema !== 'object') return schema;
  const root = schema as Record<string, unknown>;
  const defs = { ...((root.$defs ?? root.definitions ?? {}) as Record<string, unknown>) };
  const walk = (node: unknown, seen: string[]): unknown => {
    if (Array.isArray(node)) return node.map((n) => walk(n, seen));
    if (!node || typeof node !== 'object') return node;
    const { $ref, ...rest } = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    if (typeof $ref === 'string') {
      const name = $ref.replace(/^#\/(?:\$defs|definitions)\//, '');
      if (!(name in defs)) throw new Error(`Unresolvable schema reference ${$ref}`);
      if (seen.includes(name)) throw new Error(`Recursive schema reference ${$ref} can't be inlined for Groq`);
      Object.assign(out, walk(defs[name], [...seen, name]));
    }
    for (const [k, v] of Object.entries(rest)) {
      if (k === '$defs' || k === 'definitions') continue;
      // Keys beside a $ref (e.g. a description) override the definition's.
      out[k] = k === 'properties' && v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([p, s]) => [p, walk(s, seen)])) : walk(v, seen);
    }
    return out;
  };
  return walk(schema, []);
}

export function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  // Strict decoding rejects limit keywords, so they are dropped, but the model
  // must still know them (Zod enforces them afterwards): restate them in words.
  const limits = limitText(schema as Record<string, unknown>);
  for (const [k, v] of Object.entries(schema)) {
    if (DROP.has(k)) continue;
    out[k] = k === 'properties' && v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([p, s]) => [p, strictSchema(s)])) : strictSchema(v);
  }
  if (limits) out.description = out.description ? `${out.description} (${limits})` : limits.charAt(0).toUpperCase() + limits.slice(1);
  if (out.type === 'object' && out.properties) {
    out.additionalProperties = false;
    out.required = Object.keys(out.properties as object);
  }
  return out;
}

function functionTools(tools: AgentTool[]) {
  return tools.map((tool) => {
    // betaZodTool objects carry description and a JSON-schema input_schema.
    const t = tool as AgentTool & { description?: string; input_schema?: unknown };
    return {
      type: 'function' as const,
      function: { name: t.name, description: t.description ?? '', parameters: strictSchema(inlineRefs(t.input_schema ?? { type: 'object', properties: {} })) },
    };
  });
}

/** Tool-call arguments longer than this are dropped from earlier turns. */
const KEEP_ARGS_CHARS = 2000;

/**
 * Replace large arguments of tool calls already in the history with a short
 * note. Each turn resends the whole history, and Groq's free tier caps a
 * request at 8K tokens per minute: an Architect that resubmitted a ~5K-token
 * curriculum could never be answered (413, Step 34). The model keeps its
 * latest call, which is the one the tool's errors refer to.
 */
function compactEarlierCalls(messages: Message[]) {
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.tool_calls) continue;
    m.tool_calls = m.tool_calls.map((c) =>
      c.function.arguments.length > KEEP_ARGS_CHARS
        ? { ...c, function: { ...c.function, arguments: JSON.stringify({ omitted: `An earlier ${c.function.name} call (${c.function.arguments.length} characters), left out to keep the request small. Its result follows.` }) } }
        : c,
    );
  }
}

const issues = (e: z.ZodError) => e.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');

/** Run one tool call the way the Anthropic tool runner does: validate, run, return text (errors go back to the model). */
async function runTool(tools: AgentTool[], call: ToolCall): Promise<string> {
  const tool = tools.find((t) => t.name === call.function.name);
  if (!tool) return `Error: unknown tool "${call.function.name}". Available: ${tools.map((t) => t.name).join(', ')}.`;
  let args: unknown;
  try {
    args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
  } catch {
    return 'Error: the tool arguments were not valid JSON. Call the tool again with a JSON object.';
  }
  let input: unknown;
  try {
    input = tool.parse(args);
  } catch (e) {
    return e instanceof z.ZodError ? `Error: invalid input (${issues(e)}). Fix it and call the tool again.` : `Error: ${(e as Error).message}`;
  }
  try {
    const out = await tool.run(input);
    return typeof out === 'string' ? out : out.map((b) => ('text' in b ? b.text : '')).join('\n');
  } catch (e) {
    return `Error: ${(e as Error).message}`;
  }
}

// ── Provider ────────────────────────────────────────────────────────────────

export const groqProvider: LlmProvider = {
  name: 'groq',
  nativeWebSearch: false,

  defaultModel: () => 'openai/gpt-oss-120b',

  async structured(run, opts) {
    const strict = STRICT_JSON.test(run.model);
    const jsonSchema = strictSchema(inlineRefs(z.toJSONSchema(opts.schema)));
    const messages: Message[] = [
      { role: 'system', content: strict ? opts.system : `${opts.system}\n\nReply with one JSON object matching this JSON Schema, and nothing else:\n${JSON.stringify(jsonSchema)}` },
      { role: 'user', content: opts.prompt },
    ];
    const format = strict
      ? { type: 'json_schema', json_schema: { name: 'output', strict: true, schema: jsonSchema } }
      : { type: 'json_object' };

    const body: Record<string, unknown> = baseBody(run, opts.effort, opts.maxTokens ?? 16_000);
    // One repair turn: strict decoding guarantees the shape, but not the limits Zod enforces (lengths, ranges).
    for (let attempt = 0; attempt < 2; attempt++) {
      let raw: Response;
      try {
        raw = await post({ ...body, messages, response_format: format });
      } catch (e) {
        // Groq validates strict output server-side and sometimes rejects its own
        // generation (400 json_validate_failed). A resample usually succeeds,
        // so it uses up the one repair turn instead of failing the call.
        if (attempt === 0 && e instanceof AgentError && GENERATION_REJECTED.test(e.message)) continue;
        throw e;
      }
      const res = (await raw.json()) as Completion;
      record(run, res.usage);
      const choice = res.choices[0];
      if (choice?.finish_reason === 'length') {
        if (lowerEffort(body)) {
          attempt--; // a truncated turn doesn't use up the repair turn
          continue;
        }
        throw new AgentError(`${run.agent}: output truncated (max_tokens)`);
      }
      const content = choice?.message.content ?? '';
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        if (attempt === 1) throw new AgentError(`${run.agent}: response was not valid JSON`);
        messages.push({ role: 'assistant', content }, { role: 'user', content: 'That was not valid JSON. Reply with the JSON object only.' });
        continue;
      }
      const checked = opts.schema.safeParse(parsed);
      if (checked.success) return checked.data;
      if (attempt === 1) throw new AgentError(`${run.agent}: response did not match the schema (${issues(checked.error)})`);
      messages.push({ role: 'assistant', content }, { role: 'user', content: `The JSON broke these rules: ${issues(checked.error)}. Reply with the corrected JSON object only.` });
    }
    throw new AgentError(`${run.agent}: no valid structured output`);
  },

  async toolAgent(run, opts) {
    const messages: Message[] = [
      { role: 'system', content: opts.system },
      { role: 'user', content: opts.prompt },
    ];
    const tools = functionTools(opts.tools);
    let finalText = '';
    const body: Record<string, unknown> = baseBody(run, opts.effort, opts.maxTokens ?? 16_000);
    let resamples = 0;
    for (let i = 0; i < opts.maxIterations; i++) {
      let raw: Response;
      try {
        raw = await post({ ...body, messages, ...(tools.length ? { tools, tool_choice: 'auto' } : {}) });
      } catch (e) {
        if (resamples < TOOL_RESAMPLES && e instanceof AgentError && GENERATION_REJECTED.test(e.message)) {
          // Often a large tool call cut short by the allowance (Step 36: a 12-concept
          // curriculum failed 3 times at high effort), so resample with less reasoning too.
          lowerEffort(body);
          resamples++;
          i--;
          continue;
        }
        throw e;
      }
      const res = (await raw.json()) as Completion;
      record(run, res.usage);
      const choice = res.choices[0];
      if (!choice) throw new AgentError(`${run.agent}: empty response`);
      if (choice.finish_reason === 'length') {
        // Resend the same turn with less reasoning; the effort stays lowered for the rest of the loop.
        if (lowerEffort(body)) {
          i--;
          continue;
        }
        throw new AgentError(`${run.agent}: output truncated (max_tokens)`);
      }
      const msg = choice.message;
      if (msg.content) finalText = msg.content;
      if (!msg.tool_calls?.length) break;
      compactEarlierCalls(messages);
      messages.push({ role: 'assistant', content: msg.content ?? null, tool_calls: msg.tool_calls });
      for (const call of msg.tool_calls) {
        messages.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: await runTool(opts.tools, call) });
      }
      if (opts.stopWhen?.()) break;
    }
    return finalText;
  },

  async streamingToolAgent(run, opts, hooks) {
    const messages: Message[] = [
      { role: 'system', content: opts.system.map((p) => p.text).join('\n\n') },
      ...opts.messages.map((m) => ({ role: m.role, content: m.content }) as Message),
    ];
    const tools = functionTools(opts.tools);
    let all = '';
    let stoppedBy: string | null = null;

    for (let i = 0; i < opts.maxIterations && !stoppedBy; i++) {
      const abort = new AbortController();
      const res = await post(
        { ...baseBody(run, opts.effort, opts.maxTokens ?? 4_000), messages, stream: true, ...(tools.length ? { tools, tool_choice: 'auto' } : {}) },
        abort.signal,
      );
      let turn = '';
      const calls: ToolCall[] = [];
      let finish = '';
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        read: for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') break read;
            const chunk = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string | null; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> }; finish_reason?: string | null }>;
              usage?: Completion['usage'];
              x_groq?: { usage?: Completion['usage'] };
            };
            record(run, chunk.x_groq?.usage ?? chunk.usage);
            const c = chunk.choices?.[0];
            if (!c) continue;
            if (c.finish_reason) finish = c.finish_reason;
            const delta = c.delta?.content;
            if (delta) {
              const reason = hooks.guard?.(turn + delta) ?? null;
              if (reason) {
                stoppedBy = reason;
                abort.abort();
                break read;
              }
              turn += delta;
              all += delta;
              hooks.onText(delta);
            }
            for (const tc of c.delta?.tool_calls ?? []) {
              const slot = (calls[tc.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
              if (tc.id) slot.id = tc.id;
              if (tc.function?.name) slot.function.name += tc.function.name;
              if (tc.function?.arguments) slot.function.arguments += tc.function.arguments;
            }
          }
        }
      } catch (e) {
        if (!stoppedBy) throw e; // our own abort ends the read with an error
      }
      if (stoppedBy) break;
      if (finish === 'length') throw new AgentError(`${run.agent}: output truncated (max_tokens)`);
      const toolCalls = calls.filter(Boolean);
      if (!toolCalls.length) break;
      messages.push({ role: 'assistant', content: turn || null, tool_calls: toolCalls });
      for (const call of toolCalls) {
        messages.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: await runTool(opts.tools, call) });
      }
    }
    return { text: all, stoppedBy };
  },
};
