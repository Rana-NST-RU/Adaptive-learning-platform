// Cross-site request forgery guard (Phase J review). No imports, so unit tests
// can load it without a database; server/http.ts applies it to every route.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cross-site request forgery guard (Phase J review), on top of the SameSite=Lax
 * session cookie: a state-changing request from a browser must come from this
 * site. Browsers send Sec-Fetch-Site and Origin; a request from another site
 * (including a sibling subdomain, which SameSite doesn't stop) is refused.
 * Requests without either header (cron jobs, server-to-server, tests) pass,
 * since they carry no victim's cookie.
 */
export function crossSiteRefusal(req: Request): string | null {
  if (SAFE_METHODS.has(req.method)) return null;
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return `a ${site} request`;
  const origin = req.headers.get('origin');
  if (origin === null) return null;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return 'an opaque origin';
  }
  const own = [req.headers.get('x-forwarded-host'), req.headers.get('host'), process.env.APP_URL ? new URL(process.env.APP_URL).host : null];
  return own.includes(host) ? null : `origin ${origin}`;
}
