import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/server/db';
import { hashPassword, startUserSession, HttpError } from '@/server/auth';
import { handler, body } from '@/server/http';
import { consentState } from '@/server/privacy/state';
import { TERMS_VERSION } from '@/server/privacy/terms';
import { sendVerification } from '@/server/accounts';
import { clientIp, LIMITS, take } from '@/server/ratelimit';

const Input = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(200),
  // Month and year only (Step 50): enough to know who needs a parent's or school's consent.
  birthMonth: z.number().int().min(1).max(12),
  birthYear: z.number().int().min(1900),
});

export const POST = handler(async (req: Request) => {
  const { name, email, password, birthMonth, birthYear } = await body(req, Input);
  await take(LIMITS.registerIp, clientIp(req), 'Too many new accounts from here. Try again later.');
  const now = new Date();
  if (birthYear * 12 + birthMonth > now.getUTCFullYear() * 12 + now.getUTCMonth() + 1) throw new HttpError(400, 'Check your birth month and year');
  const existing = await db.query.users.findFirst({ where: eq(schema.users.email, email) });
  if (existing) throw new HttpError(409, 'An account with this email already exists');
  // Signing up is agreeing to the terms shown beside the button: record which version.
  const [user] = await db
    .insert(schema.users)
    .values({ name, email, passwordHash: await hashPassword(password), birthMonth, birthYear, termsVersion: TERMS_VERSION, termsAcceptedAt: now })
    .returning();
  await db.insert(schema.learnerProfiles).values({ userId: user!.id });
  await startUserSession(user!.id, { userAgent: req.headers.get('user-agent') });
  // Best effort: the account works without it, and the learner can ask again from the banner.
  await sendVerification({ ...user!, emailVerified: false }).catch((e) => console.error('[register] verification email', (e as Error).message));
  return { id: user!.id, name: user!.name, consent: await consentState(user!) };
});
