import { z } from 'zod';
import { confirmEmail } from '@/server/accounts';
import { body, handler } from '@/server/http';

// Confirm an email address from the emailed link (Phase J). The link opens a page with a button, so mail scanners that fetch links don't confirm it.
export const POST = handler(async (req: Request) => {
  const { token } = await body(req, z.object({ token: z.string().min(10).max(200) }));
  await confirmEmail(token);
  return { ok: true };
});
