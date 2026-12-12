// Groq adapter and provider registry, against a local fake of Groq's
// OpenAI-compatible API (no network, no key).

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Curriculum } from '../architect/rules';
import { groqProvider, inlineRefs, resetRequestLimits, strictSchema } from './groq';
import { availableProviders, modelFor, providerNameFor } from './index';
import { BudgetExceededError, type RunContext, type Usage } from './types';

type Reply = { status?: number; headers?: Record<string, string>; json?: unknown; sse?: unknown[] };
let script: (body: any, n: number) => Reply = () => ({ status: 500, json: { error: { message: 'unscripted' } } });
const bodies: any[] = [];
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = JSON.parse(raw);
    bodies.push(body);
    const r = script(body, bodies.length);
    if (r.sse) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const ev of r.sse) res.write(`data: ${typeof ev === 'string' ? ev : JSON.stringify(ev)}\n\n`);
      return res.end();
    }
    res.writeHead(r.status ?? 200, { 'content-type': 'application/json', ...(r.headers ?? {}) });
    res.end(JSON.stringify(r.json));
  });
});

const ENV = ['GROQ_API_KEY', 'GROQ_BASE_URL', 'GROQ_MODEL', 'GROQ_MODEL_TUTOR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ALP_AGENTS', 'ALP_MODEL', 'ALP_PROVIDER', 'ALP_PROVIDER_TUTOR'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let base = '';
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
});
beforeEach(() => {
  for (const k of ENV) delete process.env[k];
  process.env.GROQ_API_KEY = 'gsk_test';
  process.env.GROQ_BASE_URL = base;
  bodies.length = 0;
});
afterEach(() => {
  script = () => ({ status: 500, json: { error: { message: 'unscripted' } } });
});

function run(model = 'openai/gpt-oss-120b') {
  const usage: Usage[] = [];
  const tools: string[] = [];
  const ctx: RunContext = { id: 't', agent: 'coach', provider: 'groq', model, recordUsage: (u) => u && usage.push(u), recordTool: (n) => tools.push(n) };
  return { ctx, usage, tools };
}
const completion = (message: Record<string, unknown>, finish = 'stop') => ({
  json: { choices: [{ message: { content: null, ...message }, finish_reason: finish }], usage: { prompt_tokens: 100, completion_tokens: 20 } },
});

describe('provider registry', () => {
  it('prefers Groq when its key is set, and honours explicit and per-agent choices', () => {
    expect(availableProviders()).toEqual(['groq']);
    expect(providerNameFor('director')).toBe('groq');
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    expect(availableProviders()).toEqual(['groq', 'anthropic']);
    expect(providerNameFor('director')).toBe('groq');
    process.env.ALP_PROVIDER_TUTOR = 'anthropic';
    expect(providerNameFor('tutor')).toBe('anthropic');
    process.env.ALP_PROVIDER = 'anthropic';
    expect(providerNameFor('director')).toBe('anthropic');
    process.env.ALP_PROVIDER = 'openai';
    expect(() => providerNameFor('director')).toThrow(/Unknown LLM provider/);
  });

  it('returns null when nothing is configured, or the chosen provider has no key', () => {
    delete process.env.GROQ_API_KEY;
    expect(providerNameFor('director')).toBeNull();
    process.env.GROQ_API_KEY = 'gsk_test';
    process.env.ALP_PROVIDER = 'anthropic';
    expect(providerNameFor('director')).toBeNull();
  });

  it('keeps model settings per provider (a Claude ALP_MODEL never reaches Groq)', () => {
    process.env.ALP_MODEL = 'claude-opus-5-5';
    expect(modelFor('director', 'groq')).toBe('openai/gpt-oss-120b');
    expect(modelFor('director', 'anthropic')).toBe('claude-opus-5-5');
    process.env.GROQ_MODEL = 'openai/gpt-oss-20b';
    process.env.GROQ_MODEL_TUTOR = 'llama-3.3-70b-versatile';
    expect(modelFor('director', 'groq')).toBe('openai/gpt-oss-20b');
    expect(modelFor('tutor', 'groq')).toBe('llama-3.3-70b-versatile');
  });
});

describe('strictSchema', () => {
  it('drops limits strict decoding may reject and requires every property', () => {
    const s = strictSchema(z.toJSONSchema(z.object({ a: z.string().max(5), b: z.number().int().min(1).nullable(), c: z.array(z.object({ d: z.string().min(2) })).min(1) }))) as any;
    expect(s.$schema).toBeUndefined();
    expect(s.required).toEqual(['a', 'b', 'c']);
    expect(s.additionalProperties).toBe(false);
    expect(s.properties.a).toEqual({ type: 'string', description: 'At most 5 characters' });
    expect(JSON.stringify(s.properties.b)).toContain('"At least 1"');
    expect(s.properties.c.description).toBe('At least 1 items');
    const described = strictSchema(z.toJSONSchema(z.object({ h: z.string().max(100).describe('One warm line') }))) as any;
    expect(described.properties.h.description).toBe('One warm line (at most 100 characters)');
    expect(s.properties.c.items.additionalProperties).toBe(false);
    expect(JSON.stringify(s)).not.toMatch(/minLength|maxLength|minItems|minimum|maximum/);
  });
});

describe('inlineRefs', () => {
  it('inlines the $defs the SDK zod helper hoists (the Architect tool, Step 34)', () => {
    const tool = betaZodTool({ name: 'submit_curriculum', description: '', inputSchema: Curriculum, run: async () => '' }) as unknown as { input_schema: unknown };
    expect(JSON.stringify(tool.input_schema)).toContain('$ref'); // what Groq used to receive
    const s = strictSchema(inlineRefs(tool.input_schema)) as any;
    expect(JSON.stringify(s)).not.toMatch(/\$ref|\$defs|__schema/);
    const concept = s.properties.concepts.items;
    expect(concept.required).toEqual(['slug', 'name', 'summary', 'objectives', 'misconceptions', 'prerequisites', 'citations']);
    expect(concept.properties.misconceptions.items.type).toBe('object');
    expect(concept.properties.misconceptions.items.required).toEqual(['id', 'description']);
    expect(concept.properties.objectives.items.type).toBe('string');
  });

  it('keeps keys written beside a $ref, and leaves ref-free schemas as they were', () => {
    const s = inlineRefs({ type: 'object', properties: { a: { $ref: '#/$defs/A', description: 'mine' } }, $defs: { A: { type: 'string', description: 'theirs' } } }) as any;
    expect(s).toEqual({ type: 'object', properties: { a: { type: 'string', description: 'mine' } } });
    const plain = z.toJSONSchema(z.object({ a: z.string() }));
    expect(inlineRefs(plain)).toEqual(plain);
  });

  it('refuses references it cannot inline', () => {
    expect(() => inlineRefs({ $ref: '#/$defs/Missing' })).toThrow(/Unresolvable/);
    expect(() => inlineRefs({ type: 'object', properties: { n: { $ref: '#/$defs/N' } }, $defs: { N: { type: 'object', properties: { next: { $ref: '#/$defs/N' } } } } })).toThrow(/Recursive/);
  });
});

const Reflection = z.object({ headline: z.string().max(20), note: z.string().nullable() });

describe('structured', () => {
  it('asks for strict json_schema with reasoning effort, and repairs output Zod rejects', async () => {
    script = (_b, n) => completion({ content: JSON.stringify(n === 1 ? { headline: 'x'.repeat(40), note: null } : { headline: 'Short and sweet', note: null }) });
    const { ctx, usage } = run();
    const out = await groqProvider.structured(ctx, { system: 'sys', prompt: 'p', schema: Reflection, effort: 'medium' });
    expect(out).toEqual({ headline: 'Short and sweet', note: null });
    expect(bodies[0]).toMatchObject({ model: 'openai/gpt-oss-120b', reasoning_effort: 'medium', response_format: { type: 'json_schema', json_schema: { strict: true } } });
    expect(bodies[1].messages.at(-1).content).toMatch(/headline/);
    expect(usage).toHaveLength(2);
  });

  it('uses JSON mode with the schema in the prompt on models without strict decoding', async () => {
    script = () => completion({ content: JSON.stringify({ headline: 'ok', note: 'n' }) });
    await groqProvider.structured(run('llama-3.3-70b-versatile').ctx, { system: 'sys', prompt: 'p', schema: Reflection, effort: 'high' });
    expect(bodies[0].response_format).toEqual({ type: 'json_object' });
    expect(bodies[0].reasoning_effort).toBeUndefined();
    expect(bodies[0].messages[0].content).toMatch(/JSON Schema/);
  });

  it('resamples once when Groq rejects its own strict output (400), and gives up on a second', async () => {
    const rejected = { status: 400, json: { error: { message: 'Generated JSON does not match the expected schema. Please adjust your prompt.', code: 'json_validate_failed' } } };
    script = (_b, n) => (n === 1 ? rejected : completion({ content: JSON.stringify({ headline: 'Second try', note: null }) }));
    expect(await groqProvider.structured(run().ctx, { system: 's', prompt: 'p', schema: Reflection, effort: 'low' })).toEqual({ headline: 'Second try', note: null });
    expect(bodies).toHaveLength(2);
    bodies.length = 0;
    script = () => rejected;
    await expect(groqProvider.structured(run().ctx, { system: 's', prompt: 'p', schema: Reflection, effort: 'low' })).rejects.toThrow(/Groq 400: Generated JSON/);
    expect(bodies).toHaveLength(2);
  });

  it('gives up after one failed repair, and reports truncation', async () => {
    script = () => completion({ content: '{"headline": 5}' });
    await expect(groqProvider.structured(run().ctx, { system: 's', prompt: 'p', schema: Reflection, effort: 'low' })).rejects.toThrow(/did not match the schema/);
    script = () => completion({ content: '{"head' }, 'length');
    await expect(groqProvider.structured(run().ctx, { system: 's', prompt: 'p', schema: Reflection, effort: 'low' })).rejects.toThrow(/truncated/);
  });
});

describe('toolAgent', () => {
  it('runs tool calls through Zod, returns errors to the model, and stops on plain text', async () => {
    const calls: number[] = [];
    const add = betaZodTool({ name: 'add', description: 'Add', inputSchema: z.object({ a: z.number(), b: z.number() }), run: async ({ a, b }) => (calls.push(a + b), `sum=${a + b}`) });
    script = (_b, n) =>
      n === 1
        ? completion({ tool_calls: [{ id: 'c1', type: 'function', function: { name: 'add', arguments: '{"a":"two","b":2}' } }] }, 'tool_calls')
        : n === 2
          ? completion({ tool_calls: [{ id: 'c2', type: 'function', function: { name: 'add', arguments: '{"a":2,"b":2}' } }] }, 'tool_calls')
          : completion({ content: 'The sum is 4.' });
    const out = await groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'add 2 and 2', tools: [add], effort: 'low', maxIterations: 5 });
    expect(out).toBe('The sum is 4.');
    expect(calls).toEqual([4]);
    expect(bodies[0].tools[0]).toMatchObject({ type: 'function', function: { name: 'add', parameters: { type: 'object', required: ['a', 'b'] } } });
    expect(bodies[1].messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1', content: expect.stringMatching(/invalid input/) });
    expect(bodies[2].messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c2', content: 'sum=4' });
  });

  it('drops large arguments of earlier calls from the history, and stops when stopWhen says so (Step 34)', async () => {
    let accepted = false;
    const submit = betaZodTool({
      name: 'submit',
      description: 'Submit a draft',
      inputSchema: z.object({ draft: z.string() }),
      run: async ({ draft }) => (draft.startsWith('good') ? ((accepted = true), 'Accepted.') : 'Not accepted: fix it.'),
    });
    const big = (p: string) => JSON.stringify({ draft: p + 'x'.repeat(5000) });
    script = (_b, n) =>
      n === 1
        ? completion({ tool_calls: [{ id: 'c1', type: 'function', function: { name: 'submit', arguments: big('bad') } }] }, 'tool_calls')
        : completion({ tool_calls: [{ id: 'c2', type: 'function', function: { name: 'submit', arguments: big('good') } }] }, 'tool_calls');
    await groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [submit], effort: 'low', maxIterations: 5, stopWhen: () => accepted });
    // No closing round trip after the accepted submission.
    expect(bodies).toHaveLength(2);
    // The second request still carries the first (latest) draft in full, with its errors.
    const first = bodies[1].messages.find((m: any) => m.role === 'assistant');
    expect(first.tool_calls[0].function.arguments).toBe(big('bad'));
    expect(bodies[1].messages.at(-1)).toMatchObject({ role: 'tool', content: 'Not accepted: fix it.' });
  });

  it('retries a truncated turn with less reasoning, and gives up at low (Step 36)', async () => {
    const submit = betaZodTool({ name: 'submit', description: 'Submit', inputSchema: z.object({ draft: z.string() }), run: async () => 'Accepted.' });
    script = (_b, n) =>
      n <= 2 ? completion({ content: null }, 'length') : n === 3 ? completion({ tool_calls: [{ id: 'c1', type: 'function', function: { name: 'submit', arguments: '{"draft":"x"}' } }] }, 'tool_calls') : completion({ content: 'Done.' });
    await groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [submit], effort: 'high', maxIterations: 2 });
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(['high', 'medium', 'low', 'low']);

    bodies.length = 0;
    script = () => completion({ content: null }, 'length');
    await expect(groqProvider.structured(run().ctx, { system: 's', prompt: 'p', schema: z.object({ a: z.string() }), effort: 'medium' })).rejects.toThrow(/output truncated/);
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(['medium', 'low']);
  });

  it("resamples a turn when Groq rejects the model's own tool call, up to twice (Step 36)", async () => {
    const rejected = { status: 400, json: { error: { message: 'Failed to parse tool call arguments as JSON', code: 'tool_use_failed' } } };
    script = (_b, n) => (n <= 2 ? rejected : completion({ content: 'Done.' }));
    expect(await groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [], effort: 'high', maxIterations: 1 })).toBe('Done.');
    // Each resample also reasons less: a rejected call is often a large one cut short.
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(['high', 'medium', 'low']);

    bodies.length = 0;
    script = () => ({ status: 400, json: { error: { ...rejected.json.error, failed_generation: '{"name":"submit","arguments":{"draft":"x"' } } });
    // The model's own output is kept in the error, for diagnosis.
    await expect(groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [], effort: 'low', maxIterations: 1 })).rejects.toThrow(
      /tool call arguments as JSON \[generated: \{"name":"submit"/,
    );
    expect(bodies).toHaveLength(3);

    bodies.length = 0;
    script = (_b, n) =>
      n === 1 ? { status: 400, json: { error: { message: "Tool call validation failed: attempted to call tool 'web_search' which was not in request.tools" } } } : completion({ content: 'Done.' });
    expect(await groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [], effort: 'low', maxIterations: 1 })).toBe('Done.');
  });

  it('a third request carries only the latest large draft', async () => {
    const submit = betaZodTool({ name: 'submit', description: 'Submit', inputSchema: z.object({ draft: z.string() }), run: async () => 'Not accepted: fix it.' });
    const big = (p: string) => JSON.stringify({ draft: p + 'x'.repeat(5000) });
    script = (_b, n) =>
      n <= 2 ? completion({ tool_calls: [{ id: `c${n}`, type: 'function', function: { name: 'submit', arguments: big(`v${n}`) } }] }, 'tool_calls') : completion({ content: 'Gave up.' });
    await groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [submit], effort: 'low', maxIterations: 5 });
    const calls = bodies[2].messages.filter((m: any) => m.role === 'assistant').map((m: any) => m.tool_calls[0].function.arguments);
    expect(JSON.parse(calls[0]).omitted).toMatch(/earlier submit call/);
    expect(calls[1]).toBe(big('v2'));
  });

  it('waits out a 429 using retry-after, then succeeds', async () => {
    script = (_b, n) => (n === 1 ? { status: 429, headers: { 'retry-after': '1' }, json: { error: { message: 'rate limited' } } } : completion({ content: 'done' }));
    const t = Date.now();
    expect(await groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [], effort: 'low', maxIterations: 2 })).toBe('done');
    expect(Date.now() - t).toBeGreaterThanOrEqual(900);
  });

  it('keeps waiting out a per-minute 429 past five tries (parallel Verifier calls, Step 34)', async () => {
    const tpm = { status: 429, headers: { 'retry-after': '0.05' }, json: { error: { message: 'Rate limit reached on tokens per minute (TPM): Limit 8000, Used 7200' } } };
    script = (_b, n) => (n <= 7 ? tpm : completion({ content: 'done' }));
    expect(await groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [], effort: 'low', maxIterations: 2 })).toBe('done');
    expect(bodies).toHaveLength(8);
  });

  it('learns a per-request limit from a 413 and fits max_completion_tokens to it (Step 34)', async () => {
    resetRequestLimits();
    const tooLarge = { status: 413, json: { error: { message: 'Request too large for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Requested 11899, please reduce your message size' } } };
    script = (b, n) => (n === 1 || b.max_completion_tokens > 8000 ? tooLarge : completion({ content: 'done' }));
    const opts = { system: 's', prompt: 'p', tools: [], effort: 'low' as const, maxIterations: 2, maxTokens: 32_000 };
    expect(await groqProvider.toolAgent(run().ctx, opts)).toBe('done');
    expect(bodies[0].max_completion_tokens).toBe(32_000);
    expect(bodies[1].max_completion_tokens).toBeLessThan(8000 - 256);
    expect(bodies[1].max_completion_tokens).toBeGreaterThanOrEqual(1024);
    // Learned: the next request is fitted up front, with no 413 first.
    expect(await groqProvider.toolAgent(run().ctx, opts)).toBe('done');
    expect(bodies).toHaveLength(3);
    expect(bodies[2].max_completion_tokens).toBeLessThan(8000);
    resetRequestLimits();
  });

  it('gives up on a 413 it cannot fit, with Groq\'s message', async () => {
    resetRequestLimits();
    script = () => ({ status: 413, json: { error: { message: 'Request too large: Limit 8000, Requested 9000' } } });
    const err = await groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [], effort: 'low', maxIterations: 2, maxTokens: 1024 }).catch((e) => e);
    expect(err.message).toMatch(/Groq 413: Request too large/);
    expect(bodies).toHaveLength(1);
    resetRequestLimits();
  });

  it('fails fast with a budget error when the daily quota is exhausted', async () => {
    script = () => ({ status: 429, headers: { 'retry-after': '20' }, json: { error: { message: 'Rate limit reached for model `openai/gpt-oss-120b` on tokens per day (TPD): Limit 200000, Used 199900' } } });
    const t = Date.now();
    const err = await groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [], effort: 'low', maxIterations: 2 }).catch((e) => e);
    expect(err).toBeInstanceOf(BudgetExceededError);
    expect(err.message).toMatch(/daily limit/);
    expect(bodies).toHaveLength(1);
    expect(Date.now() - t).toBeLessThan(500);
  });

  it('surfaces non-retryable errors with Groq\'s message', async () => {
    script = () => ({ status: 400, json: { error: { message: 'model not found', type: 'invalid_request_error' } } });
    await expect(groqProvider.toolAgent(run().ctx, { system: 's', prompt: 'p', tools: [], effort: 'low', maxIterations: 2 })).rejects.toThrow(/Groq 400: model not found/);
  });
});

const delta = (d: Record<string, unknown>, finish: string | null = null) => ({ choices: [{ delta: d, finish_reason: finish }] });

describe('streamingToolAgent', () => {
  it('streams text, assembles tool-call deltas across chunks, and continues after the tool', async () => {
    const hint = betaZodTool({ name: 'reveal_hint', description: 'Hint', inputSchema: z.object({}), run: async () => 'Hint 1: think about LIFO' });
    script = (_b, n) =>
      n === 1
        ? { sse: [delta({ tool_calls: [{ index: 0, id: 'h1', function: { name: 'reveal_', arguments: '' } }] }), delta({ tool_calls: [{ index: 0, function: { name: 'hint', arguments: '{}' } }] }, 'tool_calls'), '[DONE]'] }
        : { sse: [delta({ content: 'Think about ' }), delta({ content: 'which item went in last.' }, 'stop'), { choices: [], x_groq: { usage: { prompt_tokens: 50, completion_tokens: 9 } } }, '[DONE]'] };
    const seen: string[] = [];
    const { ctx, usage } = run();
    const res = await groqProvider.streamingToolAgent(ctx, { system: [{ text: 'tutor', cache: true }, { text: 'context' }], messages: [{ role: 'user', content: 'help' }], tools: [hint], effort: 'low', maxIterations: 4 }, { onText: (d) => seen.push(d) });
    expect(res).toEqual({ text: 'Think about which item went in last.', stoppedBy: null });
    expect(seen).toEqual(['Think about ', 'which item went in last.']);
    expect(bodies[0].messages[0]).toEqual({ role: 'system', content: 'tutor\n\ncontext' });
    expect(bodies[1].messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'h1', content: 'Hint 1: think about LIFO' });
    expect(usage).toEqual([{ input_tokens: 50, output_tokens: 9 }]);
  });

  it('aborts mid-stream when the guard fires, and never shows the offending text', async () => {
    script = () => ({ sse: [delta({ content: 'Good question. ' }), delta({ content: 'The answer is (b).' }), delta({ content: ' More.' }, 'stop'), '[DONE]'] });
    const seen: string[] = [];
    const res = await groqProvider.streamingToolAgent(
      run().ctx,
      { system: [{ text: 's' }], messages: [{ role: 'user', content: 'tell me' }], tools: [], effort: 'low', maxIterations: 2 },
      { onText: (d) => seen.push(d), guard: (t) => (/answer is \(b\)/.test(t) ? 'named the correct option letter' : null) },
    );
    expect(res).toEqual({ text: 'Good question. ', stoppedBy: 'named the correct option letter' });
    expect(seen.join('')).toBe('Good question. ');
  });
});
