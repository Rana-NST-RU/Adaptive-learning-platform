import { z } from 'zod';
import { body, handler } from '@/server/http';
import { recordError } from '@/server/obs/errors';
import { clientIp, LIMITS, take } from '@/server/ratelimit';

// Browser errors (Phase J observability), sent by components/ErrorReporter.tsx.
// No sign-in needed, since pages like sign-in can break too; limited per
// address, size-capped, and scrubbed before storing. Same-site only (server/http.ts).
const Report = z.object({
  name: z.string().max(100).optional(),
  message: z.string().max(2000),
  stack: z.string().max(8000).optional(),
  path: z.string().max(500).optional(),
});

export const POST = handler(async (req: Request) => {
  await take(LIMITS.clientErrors, clientIp(req), 'Too many error reports.');
  const r = await body(req, Report);
  await recordError({ source: 'client', name: r.name, message: r.message, stack: r.stack ?? null, route: r.path ?? null });
  return { ok: true };
});
