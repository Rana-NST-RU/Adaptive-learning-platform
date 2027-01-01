// Error text scrubbing and grouping (Phase J observability).
import { describe, expect, it } from 'vitest';
import { fingerprint, normaliseMessage, normaliseRoute, scrub, topFrame } from './scrub';

describe('scrub', () => {
  it('removes emails, keys, tokens, passwords and database URLs', () => {
    const out = scrub(
      'failed for ana.b+1@school.example.in with sk-ant-api03-abcdefghijklmnop and gsk_abcdefghijkl; Authorization: Bearer eyJhbGciOi.x.y; ' +
        'postgres://app:pw@db.internal:5432/alp; /api/consent?token=abc123&x=1; password="hunter22"; id 0123456789abcdef0123456789abcdef',
    );
    expect(out).not.toMatch(/ana\.b|sk-ant|gsk_|eyJ|app:pw|abc123|hunter22|0123456789abcdef0123/);
    expect(out).toContain('[email]');
    expect(out).toContain('[key]');
    expect(out).toContain('Bearer [redacted]');
    expect(out).toContain('[database-url]');
    expect(out).toContain('token=[redacted]&x=1');
    expect(out).toContain('password="[redacted]');
    expect(out).toContain('[token]');
  });

  it('keeps ordinary error text and caps the length', () => {
    expect(scrub("Cannot read properties of undefined (reading 'id')")).toBe("Cannot read properties of undefined (reading 'id')");
    const long = scrub('x '.repeat(400));
    expect(long).toHaveLength(500);
    expect(long.endsWith('…')).toBe(true);
    expect(scrub('abc', 2)).toBe('a…');
  });
});

describe('grouping', () => {
  const stack = (line: number, hash: string) =>
    `TypeError: x\n    at Object.<anonymous> (/app/node_modules/next/dist/server.js:1:2)\n    at submitAnswer (/app/.next/server/chunks/${hash}.js:${line}:17)\n    at node:internal/process:3:4`;

  it('ignores ids, numbers, quoted values and line numbers', () => {
    expect(normaliseMessage("Item 0b7e3f4a-1c2d-4e5f-8a9b-0c1d2e3f4a5b not found after 3 tries: 'abc'")).toBe('Item <id> not found after <n> tries: <s>');
    expect(topFrame(stack(10, 'a1b2c3d4'))).toBe('submitAnswer');
    expect(topFrame('    at /app/.next/server/chunks/page-9f8e7d6c5b.js:1:2')).toBe('page.js');
    expect(topFrame('    at async run (/app/src/x.ts:1:2)')).toBe('run');
    expect(topFrame(null)).toBe('');
    const a = fingerprint({ source: 'server', name: 'TypeError', message: 'Item 12 missing', stack: stack(10, 'a1b2c3d4') });
    const b = fingerprint({ source: 'server', name: 'TypeError', message: 'Item 97 missing', stack: stack(99, 'ffee0011') });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
  });

  it('separates different errors', () => {
    const base = { source: 'server', name: 'TypeError', message: 'Item 12 missing', stack: stack(1, 'aa') };
    const fp = fingerprint(base);
    expect(fingerprint({ ...base, source: 'client' })).not.toBe(fp);
    expect(fingerprint({ ...base, name: 'RangeError' })).not.toBe(fp);
    expect(fingerprint({ ...base, message: 'Concept 12 missing' })).not.toBe(fp);
    expect(fingerprint({ ...base, stack: base.stack.replace('submitAnswer', 'nextStep') })).not.toBe(fp);
  });

  it('normalises routes', () => {
    expect(normaliseRoute('/api/sessions/0b7e3f4a-1c2d-4e5f-8a9b-0c1d2e3f4a5b/answer?x=1')).toBe('/api/sessions/:id/answer');
    expect(normaliseRoute('/api/sessions/0b7e3f4a-1c2d-4e5f-8a9b-0c1d2e3f4a5b/items/0b7e3f4a-1c2d-4e5f-8a9b-0c1d2e3f4a5c')).toBe('/api/sessions/:id/items/:id');
    expect(normaliseRoute('/verify-email/AbCdEfGhIjKlMnOpQrStUv#x')).toBe('/verify-email/:id');
    expect(normaliseRoute('/teach/classes/42')).toBe('/teach/classes/:id');
    expect(normaliseRoute('/learn')).toBe('/learn');
    expect(normaliseRoute('')).toBeNull();
    expect(normaliseRoute(null)).toBeNull();
  });
});
