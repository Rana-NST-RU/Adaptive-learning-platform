// Privacy and consent (Step 50) end to end: sign-up with a birth month and
// year, the consent gate, a parent's emailed approval, school consent for
// under-13s, data export, memory-note and account deletion, and retention.
// Real session cookies (only next/headers is faked) and a captured mailbox.

import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { startUserSession, type CurrentUser } from '../../src/server/auth';
import { requireActivePage } from '../../src/server/access';
import { setRole } from '../../src/server/admin/roles';
import { decideParentConsent, grantSchoolConsent, parentConsentView } from '../../src/server/privacy/consent';
import { runRetention } from '../../src/server/privacy/retention';
import { POST as register } from '../../src/app/api/auth/register/route';
import { GET as courses } from '../../src/app/api/courses/route';
import { POST as requestConsent } from '../../src/app/api/consent/request/route';
import { POST as parentDecision } from '../../src/app/api/consent/parent/route';
import { GET as exportMe } from '../../src/app/api/me/export/route';
import { DELETE as deleteMe } from '../../src/app/api/me/route';
import { DELETE as deleteNote } from '../../src/app/api/me/memory/route';
import { newUser } from './helpers';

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
const now = new Date();
/** Born `n` years ago, a month that has clearly passed this year (January, or the year before for January now). */
const bornAged = (n: number) =>
  now.getUTCMonth() === 0 ? { birthYear: now.getUTCFullYear() - n - 1, birthMonth: 12 } : { birthYear: now.getUTCFullYear() - n, birthMonth: 1 };

const json = (url: string, method: string, payload?: unknown) =>
  new Request(`http://app.test${url}`, {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
  });

async function signUp(age: number, name = 'Pat Young') {
  jar.clear();
  const email = `it-${randomUUID()}@test.local`;
  const res = await register(json('/api/auth/register', 'POST', { name, email, password: PASSWORD, ...bornAged(age) }));
  expect(res.status).toBe(200);
  const body = (await res.json()) as { id: string; consent: string };
  return { id: body.id, email, consent: body.consent };
}
const tokenFrom = (text: string) => decodeURIComponent(/token=([^\s]+)/.exec(text)![1]!);
const asCurrent = async (id: string): Promise<CurrentUser> => {
  const u = (await db.query.users.findFirst({ where: eq(schema.users.id, id) }))!;
  return { id: u.id, email: u.email, name: u.name, role: u.role, birthYear: u.birthYear, birthMonth: u.birthMonth, consent: 'ok', emailVerified: true };
};

describe('sign-up', () => {
  it('stores the birth month and year and says whose consent is needed', async () => {
    expect((await signUp(30)).consent).toBe('ok');
    expect((await signUp(14)).consent).toBe('parent');
    expect((await signUp(10)).consent).toBe('school');
    const u = await signUp(40);
    expect(await db.query.users.findFirst({ where: eq(schema.users.id, u.id) })).toMatchObject(bornAged(40));
  });

  it('refuses a missing or future birth date', async () => {
    const base = { name: 'X', email: `it-${randomUUID()}@test.local`, password: PASSWORD };
    expect((await register(json('/api/auth/register', 'POST', base))).status).toBe(400);
    expect((await register(json('/api/auth/register', 'POST', { ...base, birthYear: now.getUTCFullYear() + 1, birthMonth: 1 }))).status).toBe(400);
  });
});

describe('a 14-year-old', () => {
  it('can’t use the app, but can download their data, until a parent approves by email', async () => {
    const kid = await signUp(14, 'Robin Fourteen');
    expect((await courses()).status).toBe(403);
    await expect(requireActivePage()).rejects.toMatchObject({ digest: expect.stringContaining(';/consent;') });

    const dl = await exportMe();
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-disposition')).toMatch(/attachment/);
    const data = await dl.text();
    expect(data).toContain(kid.email);
    expect(data).not.toMatch(/passwordHash|tokenHash|unsubscribeToken/);

    expect((await requestConsent(json('/api/consent/request', 'POST', { parentEmail: kid.email }))).status).toBe(400);
    const parent = `parent-${randomUUID()}@test.local`;
    const sent = await requestConsent(json('/api/consent/request', 'POST', { parentEmail: parent }));
    expect(sent.status).toBe(200);
    const mail = outbox.at(-1)!;
    expect(mail.to).toBe(parent);
    expect(mail.subject).toBe('Robin would like your approval to use a learning app');
    expect(mail.text).not.toContain(kid.email);
    const token = tokenFrom(mail.text);
    expect(await db.query.consents.findFirst({ where: eq(schema.consents.userId, kid.id) })).toMatchObject({
      status: 'pending',
      tokenHash: expect.not.stringContaining(token),
    });

    expect(await parentConsentView(token)).toEqual({ child: 'Robin', status: 'pending', expired: false });
    expect(await parentConsentView('not-a-token')).toBeNull();

    const approve = await parentDecision(json('/api/consent/parent', 'POST', { token, decision: 'approve' }));
    expect(await approve.json()).toMatchObject({ status: 'granted' });
    expect((await courses()).status).toBe(200);

    expect((await parentDecision(json('/api/consent/parent', 'POST', { token, decision: 'decline' }))).status).toBe(409);
    expect((await parentDecision(json('/api/consent/parent', 'POST', { token, decision: 'withdraw' }))).status).toBe(200);
    expect((await courses()).status).toBe(403);
  });

  it('limits approval emails to three a day', async () => {
    await signUp(15);
    for (let i = 0; i < 3; i++)
      expect((await requestConsent(json('/api/consent/request', 'POST', { parentEmail: `p${i}-${randomUUID()}@test.local` }))).status).toBe(200);
    expect((await requestConsent(json('/api/consent/request', 'POST', { parentEmail: `p-${randomUUID()}@test.local` }))).status).toBe(429);
  });

  it('can’t be approved from an expired link', async () => {
    await signUp(13);
    await requestConsent(json('/api/consent/request', 'POST', { parentEmail: `p-${randomUUID()}@test.local` }));
    const token = tokenFrom(outbox.at(-1)!.text);
    const later = new Date(Date.now() + 15 * 86_400_000);
    expect(await parentConsentView(token, later)).toMatchObject({ expired: true });
    await expect(decideParentConsent(token, 'approve', later)).rejects.toMatchObject({ status: 410 });
  });
});

describe('an under-13', () => {
  it('needs the school: a parent can’t approve, a teacher can', async () => {
    const kid = await signUp(10);
    expect((await requestConsent(json('/api/consent/request', 'POST', { parentEmail: `p-${randomUUID()}@test.local` }))).status).toBe(409);
    await db.insert(schema.consents).values({ userId: kid.id, kind: 'parent', status: 'granted', noticeVersion: 'test' });
    expect((await courses()).status).toBe(403);

    const learner = await asCurrent((await newUser()).id);
    await expect(grantSchoolConsent(kid.id, learner)).rejects.toMatchObject({ status: 403 });
    const teacher = await asCurrent((await newUser()).id);
    await grantSchoolConsent(kid.id, { ...teacher, role: 'teacher' });
    expect((await courses()).status).toBe(200);
  });
});

describe('staff', () => {
  it('must be adults', async () => {
    const teen = await signUp(17);
    await expect(setRole(teen.id, 'teacher', { via: 'cli' })).rejects.toThrow(/18 or over/);
    const adult = await signUp(18);
    expect(await setRole(adult.id, 'teacher', { via: 'cli' })).toMatchObject({ changed: true });
  });
});

describe('your data', () => {
  it('deletes one memory note', async () => {
    const u = await signUp(30);
    const memory = [
      { at: '2026-12-01T10:00:00.000Z', source: 'coach' as const, note: 'likes worked examples' },
      { at: '2026-12-02T10:00:00.000Z', source: 'tutor' as const, note: 'mixes up BFS and DFS' },
    ];
    await db.update(schema.learnerProfiles).set({ memory }).where(eq(schema.learnerProfiles.userId, u.id));
    const res = await deleteNote(json('/api/me/memory', 'DELETE', { at: memory[0]!.at }));
    expect(await res.json()).toEqual({ remaining: 1 });
    expect((await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, u.id) }))!.memory).toEqual([memory[1]]);
    expect((await deleteNote(json('/api/me/memory', 'DELETE', { at: memory[0]!.at }))).status).toBe(404);
  });

  it('deletes the account and everything linked to it, keeping courses others learn', async () => {
    const u = await signUp(30);
    const [course] = await db
      .insert(schema.courses)
      .values({ slug: `it-${randomUUID()}`, title: 'Built by them', description: 'd', ownerId: u.id, source: 'agent', status: 'ready' })
      .returning();
    await db.insert(schema.tutorMessages).values({ userId: u.id, role: 'user', content: 'help me' });
    await db.insert(schema.jobs).values({ kind: 'remember', payload: { type: 'misconception_repeat', userId: u.id } });

    expect((await deleteMe(json('/api/me', 'DELETE', { password: 'wrong' }))).status).toBe(401);
    expect(await db.query.users.findFirst({ where: eq(schema.users.id, u.id) })).toBeTruthy();
    const res = await deleteMe(json('/api/me', 'DELETE', { password: PASSWORD }));
    expect(await res.json()).toEqual({ deleted: true });

    expect(await db.query.users.findFirst({ where: eq(schema.users.id, u.id) })).toBeUndefined();
    expect(await db.select().from(schema.tutorMessages).where(eq(schema.tutorMessages.userId, u.id))).toEqual([]);
    expect(await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, u.id) })).toBeUndefined();
    expect((await db.select().from(schema.jobs)).filter((j) => j.payload.userId === u.id)).toEqual([]);
    expect(await db.query.courses.findFirst({ where: eq(schema.courses.id, course!.id) })).toMatchObject({ ownerId: null });
    expect((await courses()).status).toBe(401); // signed out
  });

  it('won’t let an admin delete themselves', async () => {
    const u = await signUp(30);
    await setRole(u.id, 'admin', { via: 'cli' });
    expect((await deleteMe(json('/api/me', 'DELETE', { password: PASSWORD }))).status).toBe(403);
  });
});

describe('retention', () => {
  it('deletes old chats, strips old agent inputs, and deletes under-16 accounts nobody approved in 30 days', async () => {
    const day = 86_400_000;
    const runAt = new Date(); // this test's rows are backdated; the shared database's other rows are all recent
    const learner = (await newUser()).id;
    const [oldMsg, newMsg] = await db
      .insert(schema.tutorMessages)
      .values([
        { userId: learner, role: 'user', content: 'old', createdAt: new Date(runAt.getTime() - 181 * day) },
        { userId: learner, role: 'user', content: 'recent', createdAt: new Date(runAt.getTime() - 10 * day) },
      ])
      .returning();
    const [oldRun] = await db
      .insert(schema.agentRuns)
      .values({
        userId: learner,
        agent: 'tutor',
        trigger: 'test',
        status: 'succeeded',
        input: { message: 'quote' },
        output: { text: 'reply' },
        inputTokens: 12,
        createdAt: new Date(runAt.getTime() - 200 * day),
      })
      .returning();

    const old = new Date(runAt.getTime() - 31 * day);
    const age14atRun = bornAged(14);
    const mk = async (createdAt: Date) =>
      (
        await db
          .insert(schema.users)
          .values({ email: `it-${randomUUID()}@test.local`, name: 'Kid', passwordHash: 'x', ...age14atRun, createdAt })
          .returning()
      )[0]!.id;
    const [stale, approved, fresh] = [await mk(old), await mk(old), await mk(new Date(runAt.getTime() - 5 * day))];
    await db.insert(schema.consents).values({ userId: approved, kind: 'parent', status: 'granted', noticeVersion: 'test' });

    const r = await runRetention(runAt);
    expect(r.unapprovedAccountsDeleted).toBeGreaterThanOrEqual(1);
    const msgs = await db
      .select({ id: schema.tutorMessages.id })
      .from(schema.tutorMessages)
      .where(inArray(schema.tutorMessages.id, [oldMsg!.id, newMsg!.id]));
    expect(msgs.map((m) => m.id)).toEqual([newMsg!.id]);
    expect(await db.query.agentRuns.findFirst({ where: eq(schema.agentRuns.id, oldRun!.id) })).toMatchObject({
      input: null,
      output: null,
      toolCalls: [],
      inputTokens: 12,
    });
    const left = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(inArray(schema.users.id, [stale, approved, fresh]));
    expect(left.map((u) => u.id).sort()).toEqual([approved, fresh].sort());
  });
});
