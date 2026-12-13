import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/server/db';
import { verifyPassword, hashPassword, startUserSession, HttpError } from '@/server/auth';
import { handler, body } from '@/server/http';
import { consentState } from '@/server/privacy/state';
import { check, clientIp, LIMITS, record, take } from '@/server/ratelimit';

const Input = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(200) });

// Compared against when the email has no account, so a wrong email takes as long as a wrong password.
let dummy: Promise<string> | null = null;

export const POST = handler(async (req: Request) => {
  const { email, password } = await body(req, Input);
  await take(LIMITS.loginIp, clientIp(req));
  await check(LIMITS.loginFail, email, 'Too many wrong passwords for this account. Wait 15 minutes, or reset your password.');
  const user = await db.query.users.findFirst({ where: eq(schema.users.email, email) });
  const ok = user
    ? await verifyPassword(password, user.passwordHash)
    : (await verifyPassword(password, await (dummy ??= hashPassword('not-a-password'))), false);
  if (!user || !ok) {
    await record(LIMITS.loginFail, email);
    throw new HttpError(401, 'Wrong email or password');
  }
  await startUserSession(user.id, { userAgent: req.headers.get('user-agent') });
  return { id: user.id, name: user.name, consent: await consentState(user) };
});
