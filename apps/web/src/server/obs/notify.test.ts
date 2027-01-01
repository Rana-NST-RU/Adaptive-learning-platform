// Alert delivery to a webhook (Phase J observability).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { alertWebhook, notify } from './notify';

afterEach(() => {
  delete process.env.ALP_ALERT_WEBHOOK;
  vi.restoreAllMocks();
});

describe('notify', () => {
  it('does nothing without an https webhook', async () => {
    const fetcher = vi.fn();
    expect(await notify('hi', fetcher)).toBe(false);
    process.env.ALP_ALERT_WEBHOOK = 'http://hooks.example.org/x';
    expect(alertWebhook()).toBeNull();
    expect(await notify('hi', fetcher)).toBe(false);
    process.env.ALP_ALERT_WEBHOOK = 'nonsense';
    expect(alertWebhook()).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('posts the text for Slack-style and Discord-style hooks, capped', async () => {
    process.env.ALP_ALERT_WEBHOOK = ' https://hooks.example.org/x ';
    const fetcher = vi.fn(async () => new Response('ok'));
    expect(await notify('a'.repeat(3000), fetcher)).toBe(true);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://hooks.example.org/x');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    const body = JSON.parse(init.body as string);
    expect(body.text).toBe(body.content);
    expect(body.text).toHaveLength(1900);
  });

  it('reports a refused or failed delivery without throwing', async () => {
    process.env.ALP_ALERT_WEBHOOK = 'https://hooks.example.org/x';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await notify('hi', async () => new Response('no', { status: 404 }))).toBe(false);
    expect(
      await notify('hi', async () => {
        throw new Error('down');
      }),
    ).toBe(false);
  });
});
