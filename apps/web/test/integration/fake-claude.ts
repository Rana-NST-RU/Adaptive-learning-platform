// A scripted stand-in for the Claude Messages API, served over HTTP in the
// test process. Pointing ANTHROPIC_BASE_URL at it exercises everything real
// except the model: the SDK, the tool runner (tool_use → our tool code →
// tool_result → next request), Zod parsing of structured outputs, agent
// tracing, token budgets, the job queue and the database writes.
//
// Tests script replies per agent with on(agent, reply). An agent is matched by
// the opening of its system prompt. A reply sees the request and the tool
// results so far, so it can react (e.g. fix a draft the validator rejected).
// Unscripted requests fail the test loudly.

import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const AGENTS = {
  director: 'You are the Learning Director',
  author: 'You are the Item Author',
  blind: 'You are an expert solving a multiple-choice practice question',
  blind_open: 'You are an expert answering a short-answer practice question',
  audit: 'You are the Item Verifier',
  coach: 'You are the Coach',
  architect: 'You are the Curriculum Architect',
  lesson: 'You write the first-exposure lesson',
  lesson_review: 'You check a first-exposure lesson',
  librarian: 'You prepare documents for retrieval',
  diagnostician: 'You are the Diagnostician',
  grader: 'You grade short free-text answers',
} as const;
export type FakeAgent = keyof typeof AGENTS;

export interface FakeRequest {
  agent: FakeAgent | 'unknown';
  model: string;
  system: string;
  tools: string[];
  messages: Array<{ role: string; content: unknown }>;
  /** Text of every tool_result sent back so far, oldest first. */
  toolResults: string[];
  /** Number of earlier assistant turns in this conversation. */
  turn: number;
  /** The first user message as text (the agent's rendered prompt). */
  prompt: string;
}

export type FakeReply =
  | { toolUse: Array<{ name: string; input: unknown }> }
  | { text: string }
  /** Structured output: the JSON the SDK will parse against the Zod schema. */
  | { json: unknown }
  | { status: number; message: string };

type Script = (req: FakeRequest) => FakeReply;

const USAGE = { input_tokens: 1_200, output_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

export class FakeClaude {
  readonly requests: FakeRequest[] = [];
  private scripts = new Map<FakeAgent, Script>();
  private server: http.Server | null = null;
  private seq = 0;
  /** Server-side threads by the id of their latest reply. */
  private threads = new Map<string, { system: unknown; tools: Array<{ name: string }> | undefined; messages: Array<{ role: string; content: unknown }> }>();
  /** Requests nobody scripted; checked by assertNoStrays(). */
  readonly strays: FakeRequest[] = [];
  /** Errors thrown inside scripts (e.g. a failed expect); checked by assertNoStrays(). */
  readonly scriptErrors: string[] = [];

  on(agent: FakeAgent, script: Script): this {
    this.scripts.set(agent, script);
    return this;
  }

  reset() {
    this.scripts.clear();
    this.requests.length = 0;
    this.strays.length = 0;
    this.scriptErrors.length = 0;
  }

  calls(agent: FakeAgent) {
    return this.requests.filter((r) => r.agent === agent);
  }

  assertNoStrays() {
    if (this.scriptErrors.length) throw new Error(`Fake Claude script failed: ${this.scriptErrors.join(' | ')}`);
    if (this.strays.length) throw new Error(`Unscripted Claude calls: ${this.strays.map((s) => s.agent + ': ' + s.system.slice(0, 60)).join(' | ')}`);
  }

  async start(): Promise<string> {
    this.server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => this.handle(body, res));
    });
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop() {
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }

  private handle(raw: string, res: http.ServerResponse) {
    const send = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'request-id': `req_fake_${this.seq}` });
      res.end(JSON.stringify(payload));
    };
    type Msg = { role: string; content: unknown };
    let b: {
      model: string;
      system?: unknown;
      tools?: Array<{ name: string }>;
      messages: Msg[];
      stream?: boolean;
      thread?: { type: 'create' } | { type: 'continue'; previous_message_id: string };
    };
    try {
      b = JSON.parse(raw);
    } catch {
      return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'bad JSON' } });
    }
    if (b.stream) return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'fake Claude does not stream' } });

    // Server-side threads (the SDK tool runner uses them): a "continue" turn
    // sends only the new messages; system, tools and history live on the
    // server under the previous reply's id.
    if (b.thread?.type === 'continue') {
      const prev = this.threads.get(b.thread.previous_message_id);
      if (!prev) return send(404, { type: 'error', error: { type: 'not_found_error', message: 'thread_not_found' } });
      b = { ...b, system: prev.system, tools: prev.tools, messages: [...prev.messages, ...b.messages] };
    }

    const system = typeof b.system === 'string' ? b.system : Array.isArray(b.system) ? b.system.map((s: { text?: string }) => s.text ?? '').join('\n') : '';
    const agent = (Object.entries(AGENTS).find(([, prefix]) => system.startsWith(prefix))?.[0] ?? 'unknown') as FakeRequest['agent'];
    const toolResults = b.messages.flatMap((m) =>
      Array.isArray(m.content)
        ? m.content
            .filter((c: { type: string }) => c.type === 'tool_result')
            .map((c: { content: unknown }) =>
              typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x: { text?: string }) => x.text ?? '').join('') : '',
            )
        : [],
    );
    const req: FakeRequest = {
      agent,
      model: b.model,
      system,
      tools: (b.tools ?? []).map((t) => t.name),
      messages: b.messages,
      toolResults,
      turn: b.messages.filter((m) => m.role === 'assistant').length,
      prompt: textOf(b.messages[0]?.content),
    };
    this.requests.push(req);

    const script = agent === 'unknown' ? undefined : this.scripts.get(agent);
    if (!script) {
      this.strays.push(req);
      return send(400, { type: 'error', error: { type: 'invalid_request_error', message: `fake Claude: no script for ${agent}` } });
    }

    let reply: FakeReply;
    try {
      reply = script(req);
    } catch (e) {
      // 400, not 500: the SDK retries 5xx with backoff, which would only slow the failure down.
      this.scriptErrors.push(`${agent}: ${(e as Error).message}`);
      return send(400, { type: 'error', error: { type: 'invalid_request_error', message: `fake Claude script threw: ${(e as Error).message}` } });
    }
    if ('status' in reply) return send(reply.status, { type: 'error', error: { type: 'invalid_request_error', message: reply.message } });

    const id = `msg_fake_${++this.seq}`;
    const content =
      'toolUse' in reply
        ? reply.toolUse.map((t, i) => ({ type: 'tool_use', id: `toolu_fake_${this.seq}_${i}`, name: t.name, input: t.input }))
        : [{ type: 'text', text: 'json' in reply ? JSON.stringify(reply.json) : reply.text }];
    if (b.thread) this.threads.set(id, { system: b.system, tools: b.tools, messages: [...b.messages, { role: 'assistant', content }] });
    send(200, {
      id,
      type: 'message',
      role: 'assistant',
      model: b.model,
      content,
      stop_reason: 'toolUse' in reply ? 'tool_use' : 'end_turn',
      stop_sequence: null,
      usage: USAGE,
    });
  }
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map((c: { text?: string }) => c.text ?? '').join('\n') : '';
}

export const FAKE_USAGE_TOKENS = USAGE.input_tokens + USAGE.output_tokens;
