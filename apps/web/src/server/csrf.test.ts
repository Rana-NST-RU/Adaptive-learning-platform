// The cross-site request guard (Phase J review), and a scan that every API
// route goes through handler(), which applies it.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { crossSiteRefusal } from './csrf';

const req = (method: string, headers: Record<string, string>) => new Request('http://app.test/api/x', { method, headers: { host: 'app.test', ...headers } });

describe('crossSiteRefusal', () => {
  it('lets same-origin and header-less requests through', () => {
    expect(crossSiteRefusal(req('POST', { origin: 'http://app.test', 'sec-fetch-site': 'same-origin' }))).toBeNull();
    expect(crossSiteRefusal(req('POST', {}))).toBeNull(); // cron, server-to-server: no browser cookie to abuse
    expect(crossSiteRefusal(req('POST', { 'sec-fetch-site': 'none' }))).toBeNull(); // typed into the address bar
    expect(crossSiteRefusal(req('GET', { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }))).toBeNull(); // reads are safe
  });

  it('refuses state changes from other sites, sibling subdomains and opaque origins', () => {
    expect(crossSiteRefusal(req('POST', { origin: 'https://evil.example' }))).toMatch(/origin/);
    expect(crossSiteRefusal(req('DELETE', { 'sec-fetch-site': 'cross-site' }))).toMatch(/cross-site/);
    expect(crossSiteRefusal(req('PUT', { 'sec-fetch-site': 'same-site', origin: 'http://other.app.test' }))).toMatch(/same-site/);
    expect(crossSiteRefusal(req('POST', { origin: 'null' }))).toMatch(/opaque/);
  });

  it('accepts the proxy’s forwarded host and APP_URL', () => {
    expect(crossSiteRefusal(req('POST', { host: 'internal:3000', 'x-forwarded-host': 'learn.example', origin: 'https://learn.example' }))).toBeNull();
    process.env.APP_URL = 'https://school.example';
    try {
      expect(crossSiteRefusal(req('POST', { host: 'internal:3000', origin: 'https://school.example' }))).toBeNull();
    } finally {
      delete process.env.APP_URL;
    }
  });
});

describe('every API route', () => {
  const api = path.resolve(import.meta.dirname, '../app/api');
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  // The one-click unsubscribe link is authenticated by its token alone and must accept a mail client's POST (RFC 8058).
  const EXEMPT = ['reminders/unsubscribe/route.ts'];
  const routes = files(api)
    .filter((f) => f.endsWith('route.ts'))
    .map((f) => path.relative(api, f))
    .filter((f) => !EXEMPT.includes(f));

  it.each(routes)('%s exports only handler(...) methods', (rel) => {
    const code = readFileSync(path.join(api, rel), 'utf8');
    const exported = [...code.matchAll(/export (?:const|async function|function) (GET|POST|PUT|PATCH|DELETE)\b(.*)/g)];
    expect(exported.length).toBeGreaterThan(0);
    for (const [, method, rest] of exported) {
      const direct = /^\s*=\s*handler\(/.test(rest!);
      const viaName = /^\s*=\s*(\w+);/.exec(rest!)?.[1];
      expect(direct || (viaName !== undefined && new RegExp(`const ${viaName} = handler\\(`).test(code)), `${rel} ${method}`).toBe(true);
    }
  });
});
