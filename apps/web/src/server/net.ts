// Fetching a URL a user gave us (Phase J security review), for "build a course
// from this page". Guards against server-side request forgery:
// - only http(s), at most 3 redirects, each checked again;
// - a literal IP must be public; every address a hostname resolves to must be public, checked in the DNS
//   lookup the connection itself uses, so a name can't resolve to a public
//   address for the check and a private one for the request (DNS rebinding);
// - a byte cap while reading, and a timeout.
// Uses node:http(s) rather than fetch, which offers no hook on the lookup.

import 'server-only';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, isIPv4 } from 'node:net';

export class BlockedUrlError extends Error {}

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, including cloud metadata (169.254.169.254)
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved and broadcast
] as const)
  blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96], // NAT64 maps IPv4, including private ranges
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const)
  blocked.addSubnet(net, bits, 'ipv6');

/** Whether an address is on the public internet (not loopback, private, link-local, reserved or multicast). */
export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1]; // IPv4-mapped IPv6
  if (mapped) return isPublicAddress(mapped);
  return isIPv4(address) ? !blocked.check(address, 'ipv4') : !blocked.check(address, 'ipv6');
}

type Resolve = (host: string) => Promise<LookupAddress[]>;
const systemResolve: Resolve = (host) => new Promise((ok, fail) => dnsLookup(host, { all: true }, (e, addrs) => (e ? fail(e) : ok(addrs))));

export interface SafeGetOptions {
  maxBytes: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Tests: resolve names without DNS, and decide which addresses count as allowed. */
  resolve?: Resolve;
  allow?: (address: string) => boolean;
}

export interface SafeResponse {
  url: string;
  status: number;
  contentType: string;
  body: Uint8Array;
}

/** GET a user-supplied URL with the guards above. Throws BlockedUrlError for anything refused. */
export async function safeGet(rawUrl: string, opts: SafeGetOptions): Promise<SafeResponse> {
  const resolve = opts.resolve ?? systemResolve;
  const allow = opts.allow ?? isPublicAddress;
  let url = new URL(rawUrl);
  for (let hop = 0; ; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedUrlError('Only http(s) links are supported');
    if (url.username || url.password) throw new BlockedUrlError('Links with a user name or password are not supported');
    // Node connects to a literal IP without calling the lookup below, so check it here.
    const literal = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(literal) && !allow(literal)) throw new BlockedUrlError('Private network addresses are not allowed');
    const res = await getOnce(url, opts, resolve, allow);
    if (res.status >= 300 && res.status < 400 && res.location) {
      if (hop >= (opts.maxRedirects ?? 3)) throw new BlockedUrlError('Too many redirects');
      url = new URL(res.location, url);
      continue;
    }
    return { url: url.toString(), status: res.status, contentType: res.contentType, body: res.body };
  }
}

function getOnce(url: URL, opts: SafeGetOptions, resolve: Resolve, allow: (a: string) => boolean) {
  return new Promise<{ status: number; contentType: string; location: string | null; body: Uint8Array }>((done, fail) => {
    // Called by the socket for the actual connection: only allowed addresses get through.
    const lookup = (host: string, o: { all?: boolean }, cb: (e: Error | null, a: string | LookupAddress[], f?: number) => void) => {
      resolve(host).then(
        (addrs) => {
          const bad = addrs.find((a) => !allow(a.address));
          if (!addrs.length || bad) return cb(new BlockedUrlError('Private network addresses are not allowed'), []);
          if (o.all) cb(null, addrs);
          else cb(null, addrs[0]!.address, addrs[0]!.family);
        },
        (e: Error) => cb(e, []),
      );
    };
    const req = (url.protocol === 'https:' ? https : http).get(
      url,
      { lookup: lookup as never, timeout: opts.timeoutMs ?? 15_000, headers: { 'user-agent': 'AdaptiveLearningPlatform/2.0 (+course builder)' } },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = status >= 300 && status < 400 ? (res.headers.location ?? null) : null;
        if (location) {
          res.resume();
          return done({ status, contentType: '', location, body: new Uint8Array() });
        }
        const declared = Number(res.headers['content-length'] ?? 0);
        if (declared > opts.maxBytes) {
          req.destroy();
          return fail(new BlockedUrlError('The page is too large'));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > opts.maxBytes) {
            req.destroy();
            fail(new BlockedUrlError('The page is too large'));
          } else chunks.push(c);
        });
        res.on('end', () =>
          done({ status, contentType: String(res.headers['content-type'] ?? ''), location: null, body: new Uint8Array(Buffer.concat(chunks)) }),
        );
        res.on('error', fail);
      },
    );
    req.on('timeout', () => req.destroy(new BlockedUrlError('The page took too long to load')));
    req.on('error', fail);
  });
}
