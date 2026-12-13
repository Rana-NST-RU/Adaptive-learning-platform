import { z } from 'zod';
import { requestPasswordReset } from '@/server/accounts';
import { body, handler } from '@/server/http';
import { clientIp } from '@/server/ratelimit';

// Always the same answer, whether or not the address has an account.
export const POST = handler(async (req: Request) => {
  const { email } = await body(req, z.object({ email: z.string().trim().toLowerCase().email() }));
  return requestPasswordReset(email, clientIp(req));
});
