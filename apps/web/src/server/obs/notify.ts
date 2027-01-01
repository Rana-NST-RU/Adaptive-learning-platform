// Alert delivery (Phase J observability): one POST to `ALP_ALERT_WEBHOOK`, if
// set. The body carries the text as both `text` (Slack, Mattermost, Google
// Chat) and `content` (Discord), so a plain incoming-webhook URL from any of
// them works without code. Unset, alerts only show in the admin console.

export function alertWebhook(): string | null {
  const url = process.env.ALP_ALERT_WEBHOOK?.trim();
  if (!url) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** Send one message; true when the webhook took it. Never throws. */
export async function notify(text: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  const url = alertWebhook();
  if (!url) return false;
  const body = text.length > 1900 ? `${text.slice(0, 1899)}…` : text; // Discord's limit is 2000
  try {
    const res = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: body, content: body }),
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    if (!res.ok) console.error(`[alerts] webhook answered ${res.status}`);
    return res.ok;
  } catch (e) {
    console.error('[alerts] webhook failed:', (e as Error).message);
    return false;
  }
}
