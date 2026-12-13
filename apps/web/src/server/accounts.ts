// Accounts (Phase J): confirming an email address, resetting and changing a
// password, and the signed-in browsers on "Your data". Emailed links are
// single-use, stored only as a SHA-256 hash, and expire (a day for a
// verification link, an hour for a reset). A reset or change ends the
// account's other sessions.

import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { db, schema } from './db';
import { hashPassword, HttpError, revokeSessions, SESSION_IDLE_MS, verifyPassword, type CurrentUser } from './auth';
import { mailProvider, sendMail } from './reminders/mail';
import { appUrl } from './reminders/send';
import { escapeHtml, type Email } from './reminders/email';
import { LIMITS, take } from './ratelimit';

const HOUR = 3_600_000;
export const VERIFY_LINK_HOURS = 24;
export const RESET_LINK_HOURS = 1;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const base = () => appUrl().replace(/\/+$/, '');
const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'there';

function message(subject: string, lines: string[], link: { url: string; label: string }, footer: string): Email {
  const text = [...lines, '', `${link.label}: ${link.url}`, '', footer].join('\n');
  const html = `${lines.map((l) => (l ? `<p>${escapeHtml(l)}</p>` : '')).join('\n')}
<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>
<p style="color:#666;font-size:12px">${escapeHtml(footer)}</p>`;
  return { subject, text, html, headers: {} };
}

export function verifyEmailMessage(name: string, url: string): Email {
  return message(
    'Confirm your email address',
    [
      `Hello ${firstName(name)},`,
      '',
      'Please confirm this is your email address, so we can send you review reminders and help you if you forget your password.',
    ],
    { url, label: 'Confirm my email' },
    `The link works for ${VERIFY_LINK_HOURS} hours. If you didn’t create an account, ignore this email.`,
  );
}

export function resetEmailMessage(name: string, url: string): Email {
  return message(
    'Reset your password',
    [`Hello ${firstName(name)},`, '', 'Someone (hopefully you) asked to reset the password for this account.'],
    { url, label: 'Choose a new password' },
    `The link works for ${RESET_LINK_HOURS} hour and only once. If you didn’t ask, ignore this email: your password stays the same.`,
  );
}

/** A new single-use link of `kind` for the user; earlier unused ones of that kind stop working. */
async function issue(userId: string, kind: 'verify' | 'reset', hours: number, now: Date) {
  const token = randomBytes(32).toString('base64url');
  await db.transaction(async (tx) => {
    await tx
      .update(schema.emailTokens)
      .set({ usedAt: now })
      .where(and(eq(schema.emailTokens.userId, userId), eq(schema.emailTokens.kind, kind), isNull(schema.emailTokens.usedAt)));
    await tx.insert(schema.emailTokens).values({ userId, kind, tokenHash: hash(token), expiresAt: new Date(now.getTime() + hours * HOUR), createdAt: now });
  });
  return token;
}

/** Use a link: the live token row, now marked used, or null when it's unknown, used or expired. */
async function redeem(token: string, kind: 'verify' | 'reset', now: Date) {
  const [row] = await db
    .update(schema.emailTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(schema.emailTokens.tokenHash, hash(token)),
        eq(schema.emailTokens.kind, kind),
        isNull(schema.emailTokens.usedAt),
        gt(schema.emailTokens.expiresAt, now),
      ),
    )
    .returning();
  return row ?? null;
}

function devLog(what: string, url: string) {
  if (mailProvider() === 'log' && process.env.NODE_ENV !== 'production') console.info(`[accounts:log] ${what} link: ${url}`);
}

// ── Email verification ───────────────────────────────────────────────────────

/** Email a confirmation link (3 an hour). 409 when the address is already confirmed. */
export async function sendVerification(user: Pick<CurrentUser, 'id' | 'email' | 'name' | 'emailVerified'>, now = new Date()) {
  if (user.emailVerified) throw new HttpError(409, 'Your email address is already confirmed');
  await take(LIMITS.verifyUser, user.id, 'We’ve sent a few links already. Check your inbox (and spam), or try again in an hour.', now);
  const url = `${base()}/verify-email?token=${encodeURIComponent(await issue(user.id, 'verify', VERIFY_LINK_HOURS, now))}`;
  const sent = await sendMail(user.email, verifyEmailMessage(user.name, url));
  if (!sent.ok) throw new HttpError(502, 'We couldn’t send the email. Try again later.');
  devLog('verify', url);
  return { sentTo: user.email.replace(/(?<=.).+(?=@)/, '…') };
}

/** Confirm the address behind a verification link. */
export async function confirmEmail(token: string, now = new Date()) {
  const row = await redeem(token, 'verify', now);
  if (!row) throw new HttpError(400, 'This link has expired or was already used. Sign in and ask for a new one.');
  await db
    .update(schema.users)
    .set({ emailVerifiedAt: now })
    .where(and(eq(schema.users.id, row.userId), isNull(schema.users.emailVerifiedAt)));
  return { userId: row.userId };
}

// ── Passwords ────────────────────────────────────────────────────────────────

/**
 * Email a reset link if the address has an account. The answer is the same
 * either way, and the limits count the address whether or not it exists, so
 * the form can't be used to find out who has an account.
 */
export async function requestPasswordReset(rawEmail: string, ip: string, now = new Date()) {
  const email = rawEmail.trim().toLowerCase();
  await take(LIMITS.resetIp, ip, undefined, now);
  await take(LIMITS.resetEmail, email, 'We’ve sent a few links already. Check your inbox (and spam), or try again in an hour.', now);
  const user = await db.query.users.findFirst({ where: eq(schema.users.email, email) });
  if (user) {
    const url = `${base()}/reset-password?token=${encodeURIComponent(await issue(user.id, 'reset', RESET_LINK_HOURS, now))}`;
    const sent = await sendMail(user.email, resetEmailMessage(user.name, url));
    if (!sent.ok) console.error('[accounts] reset email failed', sent.error);
    else devLog('reset', url);
  }
  return { ok: true };
}

/**
 * Set a new password from a reset link. Proves the address too, so it is
 * marked confirmed. Every session ends; the caller signs this browser in.
 */
export async function resetPassword(token: string, password: string, now = new Date()) {
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) throw new HttpError(400, `Use ${PASSWORD_MIN} to ${PASSWORD_MAX} characters`);
  const row = await redeem(token, 'reset', now);
  if (!row) throw new HttpError(400, 'This link has expired or was already used. Ask for a new one.');
  const user = await db.query.users.findFirst({ where: eq(schema.users.id, row.userId) });
  if (!user) throw new HttpError(400, 'This link has expired or was already used. Ask for a new one.');
  await db
    .update(schema.users)
    .set({ passwordHash: await hashPassword(password), emailVerifiedAt: user.emailVerifiedAt ?? now })
    .where(eq(schema.users.id, user.id));
  await revokeSessions(user.id);
  return { userId: user.id };
}

/** Change the password while signed in: the current one is required, and other browsers are signed out. */
export async function changePassword(user: CurrentUser, current: string, next: string, keepSession: string | null) {
  if (next.length < PASSWORD_MIN || next.length > PASSWORD_MAX) throw new HttpError(400, `Use ${PASSWORD_MIN} to ${PASSWORD_MAX} characters`);
  const row = await db.query.users.findFirst({ where: eq(schema.users.id, user.id) });
  if (!row || !(await verifyPassword(current, row.passwordHash))) throw new HttpError(400, 'Your current password isn’t right');
  await db
    .update(schema.users)
    .set({ passwordHash: await hashPassword(next) })
    .where(eq(schema.users.id, user.id));
  return { signedOut: await revokeSessions(user.id, keepSession) };
}

// ── Sessions ─────────────────────────────────────────────────────────────────

/** The account's live sessions, newest first, marking this browser's. */
export async function liveSessions(userId: string, currentId: string | null, now = new Date()) {
  const rows = await db
    .select()
    .from(schema.authSessions)
    .where(
      and(
        eq(schema.authSessions.userId, userId),
        isNull(schema.authSessions.revokedAt),
        gt(schema.authSessions.expiresAt, now),
        gt(schema.authSessions.lastSeenAt, new Date(now.getTime() - SESSION_IDLE_MS)),
      ),
    )
    .orderBy(desc(schema.authSessions.lastSeenAt));
  return rows.map((s) => ({ id: s.id, userAgent: s.userAgent, lastSeenAt: s.lastSeenAt, createdAt: s.createdAt, current: s.id === currentId }));
}
