// Web search strategy: Tavily when its key is set (any provider), Claude's own
// search when ALP_WEB_SEARCH=on, otherwise none. Tavily runs against a fake.

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunContext } from './llm';
import { tavilySearch, webSearchFor } from './websearch';

const bodies: any[] = [];
const auth: string[] = [];
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    bodies.push(JSON.parse(raw));
    auth.push(String(req.headers.authorization));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ query: 'q', results: [{ title: 'BFS', url: 'https://example.org/bfs', content: 'Breadth-first search explores level by level.', score: 0.9, raw_content: null }], response_time: 0.1 }));
  });
});
const ENV = ['TAVILY_API_KEY', 'TAVILY_WEB_SEARCH', 'TAVILY_BASE_URL', 'ALP_WEB_SEARCH'];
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
  bodies.length = 0;
  auth.length = 0;
});

const run = (provider: 'groq' | 'anthropic'): RunContext => ({ id: 't', agent: 'architect', provider, model: 'm', recordUsage: () => {}, recordTool: () => {} });

describe('webSearchFor', () => {
  it('uses Tavily with any provider, capped per run', async () => {
    process.env.TAVILY_API_KEY = 'tvly-test';
    process.env.TAVILY_BASE_URL = base;
    const plan = webSearchFor(run('groq'), 2);
    expect(plan.kind).toBe('tool');
    if (plan.kind !== 'tool') return;
    const out = await plan.tool.run({ query: 'bfs shortest path' });
    expect(out).toContain('[web 1] BFS (https://example.org/bfs)');
    await plan.tool.run({ query: 'again' });
    expect(await plan.tool.run({ query: 'third' })).toMatch(/limit reached/);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toMatchObject({ query: 'bfs shortest path', max_results: 5, search_depth: 'basic' });
    expect(auth[0]).toBe('Bearer tvly-test');
  });

  it('accepts TAVILY_WEB_SEARCH as the key name', async () => {
    process.env.TAVILY_WEB_SEARCH = 'tvly-alias';
    process.env.TAVILY_BASE_URL = base;
    expect((await tavilySearch('q'))[0]!.title).toBe('BFS');
    expect(auth[0]).toBe('Bearer tvly-alias');
  });

  it('falls back to Claude\'s own search only when enabled and the provider has one; otherwise none', () => {
    expect(webSearchFor(run('anthropic')).kind).toBe('none');
    process.env.ALP_WEB_SEARCH = 'on';
    expect(webSearchFor(run('anthropic'))).toEqual({ kind: 'native', maxUses: 4, via: 'provider' });
    expect(webSearchFor(run('groq')).kind).toBe('none');
  });
});
