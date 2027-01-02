// The production settings check (Phase J deployment).
import { describe, expect, it } from 'vitest';
import { checkEnv } from './env-check';

const good = {
  DATABASE_URL: 'postgres://app:pw@db.internal:5432/alp?sslmode=require',
  AUTH_SECRET: 'x'.repeat(48),
  APP_URL: 'https://learn.example.org',
  CRON_SECRET: 'c'.repeat(32),
  RESEND_API_KEY: 're_test',
  MAIL_FROM: 'Learn <learn@example.org>',
  GROQ_API_KEY: 'gsk_test',
  ALP_GLOBAL_DAILY_TOKEN_BUDGET: '2000000',
  ALP_ALERT_WEBHOOK: 'https://hooks.example.org/alerts/abc',
  ALP_OPERATOR_NAME: 'Example Learning',
  ALP_PRIVACY_CONTACT: 'privacy@example.org',
};
const check = (env: Record<string, string | undefined>, pythonReady = true) => checkEnv(env, { pythonReady });

describe('checkEnv', () => {
  it('passes a complete production setup', () => {
    expect(check(good)).toEqual({ errors: [], warnings: [] });
  });

  it('stops on missing or weak essentials', () => {
    const { errors } = check({ ...good, DATABASE_URL: 'mysql://x', AUTH_SECRET: 'short', APP_URL: 'http://learn.example.org', CRON_SECRET: 'abc' });
    expect(errors).toEqual([
      'DATABASE_URL must be a postgres:// URL.',
      'AUTH_SECRET is shorter than 32 characters (try: openssl rand -base64 48).',
      'APP_URL must use https:// (sign-in cookies are only sent over https).',
      'CRON_SECRET is shorter than 24 characters.',
    ]);
    expect(check({}).errors).toHaveLength(4);
    expect(check({ ...good, AUTH_SECRET: 'change-me' }).errors).toEqual(['AUTH_SECRET is not set.']);
    expect(check({ ...good, AUTH_SECRET: 'x'.repeat(31) }).errors).toHaveLength(1);
    expect(check({ ...good, AUTH_SECRET: 'x'.repeat(32) }).errors).toEqual([]);
    expect(check({ ...good, APP_URL: 'not a url' }).errors).toEqual(['APP_URL is not a valid URL.']);
  });

  it('allows plain http only on this machine', () => {
    expect(check({ ...good, APP_URL: 'http://localhost:3000' }).errors).toEqual([]);
    expect(check({ ...good, APP_URL: 'http://127.0.0.1:3000' }).errors).toEqual([]);
  });

  it('warns about what still works without', () => {
    const { RESEND_API_KEY: _r, GROQ_API_KEY: _g, ...rest } = good;
    const { ALP_ALERT_WEBHOOK: _w, ...bare } = rest;
    expect(check(rest, false).warnings.map((w) => w.split(' ')[0])).toEqual(['No', 'No', 'The']);
    expect(check(bare, false).warnings.map((w) => w.split(' ')[0])).toEqual(['No', 'No', 'ALP_ALERT_WEBHOOK', 'The']);
    expect(check({ ...good, ALP_GLOBAL_DAILY_TOKEN_BUDGET: '' }).warnings).toEqual([
      'ALP_GLOBAL_DAILY_TOKEN_BUDGET is not set: nothing caps the whole server’s daily model spend.',
    ]);
  });

  it('needs an https alert webhook (Phase J observability)', () => {
    expect(check({ ...good, ALP_ALERT_WEBHOOK: 'http://hooks.example.org/x' }).errors).toEqual(['ALP_ALERT_WEBHOOK must be an https:// URL.']);
    expect(check({ ...good, ALP_ALERT_WEBHOOK: 'not a url' }).errors).toEqual(['ALP_ALERT_WEBHOOK must be an https:// URL.']);
  });

  it('needs a privacy contact that is an email address or an https page (Phase J privacy)', () => {
    expect(check({ ...good, ALP_PRIVACY_CONTACT: 'https://example.org/contact' }).errors).toEqual([]);
    expect(check({ ...good, ALP_PRIVACY_CONTACT: 'http://example.org/contact' }).errors).toEqual(['ALP_PRIVACY_CONTACT must be an email address or an https:// URL.']);
    expect(check({ ...good, ALP_PRIVACY_CONTACT: 'call us' }).errors).toHaveLength(1);
    const unnamed = check({ ...good, ALP_OPERATOR_NAME: ' ' });
    expect(unnamed.errors).toEqual([]);
    expect(unnamed.warnings).toEqual([expect.stringContaining('ALP_OPERATOR_NAME or ALP_PRIVACY_CONTACT is not set')]);
    expect(check({ ...good, ALP_PRIVACY_CONTACT: undefined }).warnings).toHaveLength(1);
  });

  it('never repeats a value in what it reports', () => {
    const r = check({ ...good, AUTH_SECRET: 'secret-value-123', CRON_SECRET: 'cron-value' });
    expect(JSON.stringify(r)).not.toMatch(/secret-value-123|cron-value|gsk_test|re_test|hooks\.example|privacy@/);
  });
});
