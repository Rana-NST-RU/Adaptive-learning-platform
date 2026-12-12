import { unsubscribe } from '@/server/reminders/send';

// No-login unsubscribe link from reminder emails (Step 45). GET from the link,
// POST from mail clients' one-click button (RFC 8058). Same answer either way,
// so the response never reveals whether a token exists.

const page = (title: string, text: string) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1>${title}</h1><p>${text}</p><p><a href="/learn">Back to learning</a></p></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  );

async function handle(req: Request) {
  await unsubscribe(new URL(req.url).searchParams.get('token') ?? '');
  return page('Review reminders are off', 'You won’t get review reminder emails any more. You can turn them back on from your dashboard.');
}

export const GET = handle;
export const POST = handle;
