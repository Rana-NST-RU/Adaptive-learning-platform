// The safe fetch for user-supplied URLs (Phase J): private addresses refused
// at connect time, redirects re-checked, size capped. A local server stands in
// for the internet; tests choose which addresses count as allowed.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BlockedUrlError, isPublicAddress, safeGet } from './net';

let server: http.Server;
let port = 0;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/ok') return res.end('<title>Hi</title>hello');
    if (req.url === '/to-metadata') return res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end();
    if (req.url === '/to-ok') return res.writeHead(301, { location: '/ok' }).end();
    if (req.url === '/loop') return res.writeHead(302, { location: '/loop' }).end();
    if (req.url === '/big-declared') return res.writeHead(200, { 'content-length': '5000' }).end('x'.repeat(5000));
    if (req.url === '/big-chunked') {
      res.writeHead(200);
      for (let i = 0; i < 10; i++) res.write('y'.repeat(500));
      return res.end();
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

/** "site.test" is the local server; it alone is allowed. */
const opts = { maxBytes: 1000, resolve: async () => [{ address: '127.0.0.1', family: 4 }], allow: (a: string) => a === '127.0.0.1' };
const site = (path: string) => `http://site.test:${port}${path}`;

describe('isPublicAddress', () => {
  it.each(['8.8.8.8', '93.184.216.34', '2606:4700::1111', '::ffff:8.8.8.8'])('%s is public', (a) => expect(isPublicAddress(a)).toBe(true));
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '64:ff9b::a00:1',
  ])('%s is not', (a) => expect(isPublicAddress(a)).toBe(false));
});

describe('safeGet', () => {
  it('refuses loopback by address or by a name that resolves to it', async () => {
    await expect(safeGet(`http://127.0.0.1:${port}/ok`, { maxBytes: 1000 })).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(safeGet(`http://localhost:${port}/ok`, { maxBytes: 1000 })).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(safeGet(`http://[::1]:${port}/ok`, { maxBytes: 1000 })).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(safeGet(site('/ok'), { maxBytes: 1000, resolve: opts.resolve })).rejects.toBeInstanceOf(BlockedUrlError); // a public-looking name
  });

  it('fetches an allowed page and follows a redirect that stays allowed', async () => {
    expect(new TextDecoder().decode((await safeGet(site('/ok'), opts)).body)).toContain('hello');
    expect(await safeGet(site('/to-ok'), opts)).toMatchObject({ status: 200, url: site('/ok') });
  });

  it('re-checks redirects and stops loops', async () => {
    await expect(safeGet(site('/to-metadata'), opts)).rejects.toThrow('Private network addresses are not allowed');
    await expect(safeGet(site('/loop'), opts)).rejects.toThrow('Too many redirects');
  });

  it('caps the size whether or not it is declared', async () => {
    await expect(safeGet(site('/big-declared'), opts)).rejects.toThrow('The page is too large');
    await expect(safeGet(site('/big-chunked'), opts)).rejects.toThrow('The page is too large');
  });

  it('refuses other schemes and embedded credentials', async () => {
    await expect(safeGet('file:///etc/passwd', opts)).rejects.toThrow('Only http(s) links are supported');
    await expect(safeGet(`http://user:pw@site.test:${port}/ok`, opts)).rejects.toThrow('user name or password');
  });
});
