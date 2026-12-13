import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { resetPassword } from '@/server/accounts';
import { startUserSession } from '@/server/auth';
import { db, schema } from '@/server/db';
import { body, handler } from '@/server/http';
import { consentState } from '@/server/privacy/state';

// Set a new password from a reset link: every other session ends, and this browser is signed in.
export const POST = handler(async (req: Request) => {
  const { token, password } = await body(req, z.object({ token: z.string().min(10).max(200), password: z.string().max(200) }));
  const { userId } = await resetPassword(token, password);
  await startUserSession(userId, { userAgent: req.headers.get('user-agent') });
  const user = (await db.query.users.findFirst({ where: eq(schema.users.id, userId) }))!;
  return { consent: await consentState(user) };
});
