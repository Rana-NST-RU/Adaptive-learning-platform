// Outgoing email. With RESEND_API_KEY and MAIL_FROM set, mail goes through
// Resend's HTTP API (plain fetch, no SDK). Without them nothing leaves the
// server: the "log" provider records the send so local runs and tests work.

import type { Email } from './email';

export interface MailResult {
  provider: 'resend' | 'log';
  ok: boolean;
  error?: string;
}

export function mailProvider(): MailResult['provider'] {
  return process.env.RESEND_API_KEY && process.env.MAIL_FROM ? 'resend' : 'log';
}

export async function sendMail(to: string, email: Email): Promise<MailResult> {
  if (mailProvider() === 'log') {
    console.info(`[mail:log] to=${to.replace(/(?<=.).+(?=@)/, '…')} subject="${email.subject}"`);
    return { provider: 'log', ok: true };
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to: [to], subject: email.subject, text: email.text, html: email.html, headers: email.headers }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { provider: 'resend', ok: false, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
    return { provider: 'resend', ok: true };
  } catch (e) {
    return { provider: 'resend', ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
