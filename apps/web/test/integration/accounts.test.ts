// Accounts (Phase J) through the routes: revocable sessions with absolute and
// idle expiry, signing out everywhere else, email verification, password reset
// and change, rate limits on sign-in and emailed links, the soft gate for
// unverified addresses, and retention of the new tables. Real session cookies
// (only next/headers is faked) and a captured mailbox.

import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { SignJWT } from 'jose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { getUser, SESSION_IDLE_MS } from '../../src/server/auth';
import { setRole } from '../../src/server/admin/roles';
import { runRetention } from '../../src/server/privacy/retention';
import { sendDueReminders } from '../../src/server/reminders/send';
import { POST as register } from '../../src/app/api/auth/register/route';
import { POST as login } from '../../src/app/api/auth/login/route';
import { POST as logout } from '../../src/app/api/auth/logout/route';
import { POST as verify } from '../../src/app/api/auth/verify/route';
import { POST as resend } from '../../src/app/api/auth/verify/resend/route';
import { POST as forgot } from '../../src/app/api/auth/password/forgot/route';
import { POST as reset } from '../../src/app/api/auth/password/reset/route';
import { POST as change } from '../../src/app/api/auth/password/change/route';
import { GET as sessionsGet, POST as sessionsPost } from '../../src/app/api/auth/sessions/route';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (n: string) => void jar.delete(n),
  }),
}));
const outbox: Array<{ to: string; subject: string; text: string }> = [];
vi.mock('../../src/server/reminders/mail', () => ({
  mailProvider: () => 'resend',
  sendMail: async (to: string, e: { subject: string; text: string }) => {
    outbox.push({ to, subject: e.subject, text: e.text });
    return { provider: 'resend', ok: true };
  },
}));
process.env.AUTH_SECRET = 'integration-test-secret-not-for-production';

const PASSWORD = 'correct-horse-battery';
const COOKIE = 'alp_session';
const json = (payload?: unknown, headers: Record<string, string> = {}) =>
  new Request('http://app.test/', {
    method: 'POST',
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { 'content-type': 'application/json', 'user-agent': 'TestBrowser/1.0', ...headers },
  });
const read = async <T = { error?: string }>(res: Response) => ({ status: res.status, body: (await res.json()) as T });
const tokenIn = (text: string) => decodeURIComponent(/token=([^\s]+)/.exec(text)![1]!);
const mailTo = (email: string) => outbox.filter((m) => m.to === email);
/** A fresh address per test: limits count per address and per account. */
const ip = () => ({ 'x-forwarded-for': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });

async function signUp() {
  jar.clear();
  const email = `acc-${randomUUID()}@test.local`;
  const res = await register(json({ name: 'Sam Account', email, password: PASSWORD, birthMonth: 1, birthYear: 1990 }, ip()));
  expect(res.status).toBe(200);
  const { id } = (await res.json()) as { id: string };
  return { id, email, cookie: jar.get(COOKIE)! };
}
async function signIn(email: string, password = PASSWORD, headers = ip()) {
  jar.clear();
  const res = await login(json({ email, password }, headers));
  return { status: res.status, cookie: jar.get(COOKIE) };
}
async function as(cookie: string | undefined) {
  jar.clear();
  if (cookie) jar.set(COOKIE, cookie);
  return getUser();
}

beforeEach(() => {
  outbox.length = 0;
});

describe('sessions', () => {
  it('end on sign-out, and the same cookie no longer works', async () => {
    const u = await signUp();
    expect((await as(u.cookie))?.id).toBe(u.id);
    jar.set(COOKIE, u.cookie);
    await logout();
    expect(await as(u.cookie)).toBeNull();
  });

  it('end after 14 days idle, after their expiry, and for cookies that name no session', async () => {
    const u = await signUp();
    const sid = (await db.select().from(schema.authSessions).where(eq(schema.authSessions.userId, u.id)))[0]!.id;
    await db
      .update(schema.authSessions)
      .set({ lastSeenAt: new Date(Date.now() - 2 * 3_600_000) })
      .where(eq(schema.authSessions.id, sid));
    expect(await as(u.cookie)).not.toBeNull();
    const touched = (await db.query.authSessions.findFirst({ where: eq(schema.authSessions.id, sid) }))!;
    expect(Date.now() - touched.lastSeenAt.getTime()).toBeLessThan(60_000); // a visit keeps it alive

    await db
      .update(schema.authSessions)
      .set({ lastSeenAt: new Date(Date.now() - SESSION_IDLE_MS - 60_000) })
      .where(eq(schema.authSessions.id, sid));
    expect(await as(u.cookie)).toBeNull();
    await db
      .update(schema.authSessions)
      .set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.authSessions.id, sid));
    expect(await as(u.cookie)).toBeNull();

    const old = await new SignJWT({ sub: u.id })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('1d')
      .sign(new TextEncoder().encode(process.env.AUTH_SECRET));
    expect(await as(old)).toBeNull(); // a pre-Phase-J cookie
  });

  it('can be listed and the others signed out', async () => {
    const u = await signUp();
    const laptop = (await signIn(u.email)).cookie!;
    const phone = (await signIn(u.email)).cookie!;
    await as(phone);
    const list = await read<Array<{ current: boolean; userAgent: string }>>(await sessionsGet());
    expect(list.body).toHaveLength(3);
    expect(list.body.filter((s) => s.current)).toHaveLength(1);
    expect(list.body[0]!.userAgent).toBe('TestBrowser/1.0');

    await as(phone);
    expect((await read(await sessionsPost(json({ action: 'sign_out_others' })))).body).toEqual({ signedOut: 2 });
    expect(await as(laptop)).toBeNull();
    expect(await as(u.cookie)).toBeNull();
    expect((await as(phone))?.id).toBe(u.id);
  });
});

describe('email verification', () => {
  it('emails a link at sign-up that confirms the address once', async () => {
    const u = await signUp();
    expect((await as(u.cookie))?.emailVerified).toBe(false);
    const [mail] = mailTo(u.email);
    expect(mail!.subject).toBe('Confirm your email address');
    const token = tokenIn(mail!.text);
    jar.clear();
    expect((await verify(json({ token }))).status).toBe(200);
    expect((await as(u.cookie))?.emailVerified).toBe(true);
    expect((await verify(json({ token }))).status).toBe(400);
    expect((await resend()).status).toBe(409);
  });

  it('refuses expired links and a superseded one, and limits resends', async () => {
    const u = await signUp();
    const first = tokenIn(mailTo(u.email)[0]!.text);
    await as(u.cookie);
    expect((await resend()).status).toBe(200);
    const second = tokenIn(mailTo(u.email)[1]!.text);
    expect((await verify(json({ token: first }))).status).toBe(400); // a newer link replaces it
    await db
      .update(schema.emailTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.emailTokens.userId, u.id));
    expect((await verify(json({ token: second }))).status).toBe(400);

    await as(u.cookie);
    expect((await resend()).status).toBe(200);
    expect((await resend()).status).toBe(429); // 3 an hour: the sign-up email and two resends
  });

  it('gates email and staff roles until the address is confirmed', async () => {
    const u = await signUp();
    const [row] = await db
      .insert(schema.users)
      .values({ email: `admin-${randomUUID()}@test.local`, name: 'Admin', passwordHash: 'x', role: 'admin' })
      .returning();
    const admin = {
      id: row!.id,
      email: row!.email,
      name: 'Admin',
      role: 'admin' as const,
      birthYear: null,
      birthMonth: null,
      consent: 'ok' as const,
      emailVerified: true,
    };
    await expect(setRole(u.id, 'teacher', { via: 'portal', actor: admin })).rejects.toThrow(/hasn’t confirmed their email/);

    await db.update(schema.learnerProfiles).set({ remindersEnabled: true, unsubscribeToken: randomUUID() }).where(eq(schema.learnerProfiles.userId, u.id));
    const before = await sendDueReminders(); // not even considered while unverified
    await db.update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, u.id));
    expect((await sendDueReminders()).considered - before.considered).toBe(1);
    expect(await setRole(u.id, 'teacher', { via: 'portal', actor: admin })).toMatchObject({ changed: true });
  });
});

describe('passwords', () => {
  it('reset by email: same answer for unknown addresses, ends every session, signs this browser in', async () => {
    const u = await signUp();
    const other = (await signIn(u.email)).cookie!;
    outbox.length = 0;

    const unknown = await read(await forgot(json({ email: `nobody-${randomUUID()}@test.local` }, ip())));
    const known = await read(await forgot(json({ email: u.email.toUpperCase() }, ip())));
    expect(unknown).toEqual(known);
    expect(outbox).toHaveLength(1);
    const token = tokenIn(mailTo(u.email)[0]!.text);

    jar.clear();
    expect((await reset(json({ token, password: 'short' }))).status).toBe(400); // checked before the link is used up
    expect((await reset(json({ token, password: 'a-new-long-password' }))).status).toBe(200);
    const fresh = jar.get(COOKIE)!;
    expect((await as(fresh))?.emailVerified).toBe(true); // the link proved the address
    expect(await as(u.cookie)).toBeNull();
    expect(await as(other)).toBeNull();
    expect((await reset(json({ token, password: 'another-long-password' }))).status).toBe(400);

    expect((await signIn(u.email)).status).toBe(401);
    expect((await signIn(u.email, 'a-new-long-password')).status).toBe(200);
  });

  it('limits reset emails per address whether or not it has an account', async () => {
    for (const email of [`ghost-${randomUUID()}@test.local`, (await signUp()).email]) {
      for (let i = 0; i < 3; i++) expect((await forgot(json({ email }, ip()))).status).toBe(200);
      expect((await forgot(json({ email }, ip()))).status).toBe(429);
    }
  });

  it('changes with the current password and signs out other browsers', async () => {
    const u = await signUp();
    const other = (await signIn(u.email)).cookie!;
    await as(u.cookie);
    expect((await change(json({ current: 'wrong-password', next: 'a-new-long-password' }))).status).toBe(400);
    expect((await read(await change(json({ current: PASSWORD, next: 'a-new-long-password' })))).body).toEqual({ signedOut: 1 });
    expect((await as(u.cookie))?.id).toBe(u.id);
    expect(await as(other)).toBeNull();
  });
});

describe('sign-in limits', () => {
  it('slow down guessing one account, with the same answer for unknown emails', async () => {
    const u = await signUp();
    const unknown = await read(await login(json({ email: `nobody-${randomUUID()}@test.local`, password: 'x' }, ip())));
    const wrong = await read(await login(json({ email: u.email, password: 'x' }, ip())));
    expect(unknown).toEqual(wrong);
    for (let i = 0; i < 4; i++) expect((await signIn(u.email, 'wrong')).status).toBe(401);
    expect((await signIn(u.email)).status).toBe(429); // even the right password waits
    expect((await signIn((await signUp()).email)).status).toBe(200); // other accounts are unaffected
  });

  it('cap attempts from one address', async () => {
    const from = ip();
    await db.insert(schema.rateEvents).values(Array.from({ length: 300 }, () => ({ bucket: 'login_ip', key: from['x-forwarded-for'] })));
    const u = await signUp();
    expect((await signIn(u.email, PASSWORD, from)).status).toBe(429);
    expect((await signIn(u.email, PASSWORD, ip())).status).toBe(200);
  });
});

describe('retention', () => {
  it('prunes old rate counts, used links and ended sessions', async () => {
    const u = await signUp();
    const long = new Date(Date.now() - 40 * 86_400_000);
    await db.insert(schema.rateEvents).values({ bucket: 'retention_test', key: u.id, at: long });
    await db.update(schema.emailTokens).set({ usedAt: long }).where(eq(schema.emailTokens.userId, u.id));
    const [ended] = await db.insert(schema.authSessions).values({ userId: u.id, expiresAt: long, lastSeenAt: long }).returning();
    await runRetention();
    expect(
      await db
        .select()
        .from(schema.rateEvents)
        .where(and(eq(schema.rateEvents.bucket, 'retention_test'), eq(schema.rateEvents.key, u.id))),
    ).toEqual([]);
    expect(await db.select().from(schema.emailTokens).where(eq(schema.emailTokens.userId, u.id))).toEqual([]);
    expect(await db.query.authSessions.findFirst({ where: eq(schema.authSessions.id, ended!.id) })).toBeUndefined();
    expect((await as(u.cookie))?.id).toBe(u.id); // the live session stays
  });
});
