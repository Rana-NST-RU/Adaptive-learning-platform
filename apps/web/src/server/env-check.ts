// Production settings check (Phase J deployment). Run once when the server
// starts (src/instrumentation.ts): errors stop it before it takes traffic,
// warnings are logged. Pure: takes the environment, never prints a value.

import { contactHref } from './privacy/operator';

export interface EnvReport {
  errors: string[];
  warnings: string[];
}

export const AUTH_SECRET_MIN = 32;
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

export function checkEnv(env: Record<string, string | undefined>, o: { pythonReady: boolean }): EnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const has = (k: string) => !!env[k]?.trim();

  if (!has('DATABASE_URL')) errors.push('DATABASE_URL is not set.');
  else if (!/^postgres(ql)?:\/\//.test(env.DATABASE_URL!)) errors.push('DATABASE_URL must be a postgres:// URL.');

  const secret = env.AUTH_SECRET ?? '';
  if (!secret || secret === 'change-me') errors.push('AUTH_SECRET is not set.');
  else if (secret.length < AUTH_SECRET_MIN) errors.push(`AUTH_SECRET is shorter than ${AUTH_SECRET_MIN} characters (try: openssl rand -base64 48).`);

  if (!has('APP_URL')) errors.push('APP_URL is not set: email links (sign-up, password reset, parent approval) would point nowhere.');
  else {
    let url: URL | null = null;
    try {
      url = new URL(env.APP_URL!);
    } catch {
      errors.push('APP_URL is not a valid URL.');
    }
    if (url && url.protocol !== 'https:' && !LOCAL.has(url.hostname)) errors.push('APP_URL must use https:// (sign-in cookies are only sent over https).');
  }

  // Retention is a promise in the privacy notice, so a server that can't run it doesn't start.
  if (!has('CRON_SECRET')) errors.push('CRON_SECRET is not set: the daily data-retention job (and reminders and question upkeep) could not run.');
  else if (env.CRON_SECRET!.length < 24) errors.push('CRON_SECRET is shorter than 24 characters.');

  if (!(has('RESEND_API_KEY') && has('MAIL_FROM')))
    warnings.push(
      'No email provider (RESEND_API_KEY and MAIL_FROM): emails are only logged, so nobody can confirm an address, reset a password or get a parent’s approval.',
    );
  if (!has('GROQ_API_KEY') && !has('ANTHROPIC_API_KEY') && !has('ANTHROPIC_AUTH_TOKEN'))
    warnings.push('No model key (GROQ_API_KEY or ANTHROPIC_API_KEY): the AI assistants are off; practice works from the seed question banks.');
  else if (!has('ALP_GLOBAL_DAILY_TOKEN_BUDGET')) warnings.push('ALP_GLOBAL_DAILY_TOKEN_BUDGET is not set: nothing caps the whole server’s daily model spend.');
  if (has('ALP_ALERT_WEBHOOK')) {
    let hook: URL | null = null;
    try {
      hook = new URL(env.ALP_ALERT_WEBHOOK!);
    } catch {}
    if (!hook || hook.protocol !== 'https:') errors.push('ALP_ALERT_WEBHOOK must be an https:// URL.');
  } else warnings.push('ALP_ALERT_WEBHOOK is not set: alerts (new errors, failing agents, slow steps, budgets) only show in the admin console.');
  // Phase J privacy: the notice and terms name who runs the app and how to reach them.
  if (has('ALP_PRIVACY_CONTACT') && !contactHref(env.ALP_PRIVACY_CONTACT!.trim())) errors.push('ALP_PRIVACY_CONTACT must be an email address or an https:// URL.');
  if (!has('ALP_PRIVACY_CONTACT') || !has('ALP_OPERATOR_NAME'))
    warnings.push('ALP_OPERATOR_NAME or ALP_PRIVACY_CONTACT is not set: the privacy notice and terms don’t say who runs the app or how to reach them.');
  if (!o.pythonReady) warnings.push('The Python runtime is missing (PYTHON_WASI_DIR): coding exercises are not served.');
  return { errors, warnings };
}
