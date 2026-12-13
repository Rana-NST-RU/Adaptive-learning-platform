// Consent for learners under 16 (Step 50). A 13–15-year-old's parent approves
// by an emailed link; under 13 only a school can (grantSchoolConsent, called
// when a learner joins a class in Step 51). Until a consent covers them, the
// account can't practise (requireUser in auth.ts) but can still export or
// delete itself. The parent's link stays their way to withdraw.

import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { and, count, desc, eq, gte } from 'drizzle-orm';
import { db, schema } from '../db';
import { HttpError, type CurrentUser } from '../auth';
import { mailProvider, sendMail } from '../reminders/mail';
import { appUrl } from '../reminders/send';
import { escapeHtml, type Email } from '../reminders/email';
import { PARENT_LINK_DAYS, type Birth } from './age';
import { consentState } from './state';
import { NOTICE_VERSION } from './notice';

export { consentState, type ConsentState } from './state';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const DAY = 86_400_000;
/** Parent emails per learner per day: enough for a typo, not enough to spam someone. */
const REQUESTS_PER_DAY = 3;

export function parentEmail(i: { childName: string; url: string; privacyUrl: string }): Email {
  const child = i.childName.trim().split(/\s+/)[0] || 'Your child';
  const subject = `${child} would like your approval to use a learning app`;
  const text = [
    `Hello,`,
    '',
    `${child} has signed up for an adaptive learning app and gave this address as their parent or guardian's. Because they are under 16, they can't use it until you approve.`,
    '',
    `It keeps their answers and progress, and sends their questions, answers and tutor chats (never their name or email) to an AI provider to tutor and grade them. Tutor chats are deleted after 180 days. The full notice: ${i.privacyUrl}`,
    '',
    `Approve or decline: ${i.url}`,
    '',
    `Keep this email: the same link lets you withdraw your approval later. If you don't know ${child}, ignore it and the account is deleted after 30 days.`,
  ].join('\n');
  const html = `<p>Hello,</p>
<p>${escapeHtml(child)} has signed up for an adaptive learning app and gave this address as their parent or guardian’s. Because they are under 16, they can’t use it until you approve.</p>
<p>It keeps their answers and progress, and sends their questions, answers and tutor chats (never their name or email) to an AI provider to tutor and grade them. Tutor chats are deleted after 180 days. <a href="${escapeHtml(i.privacyUrl)}">Read the full notice</a>.</p>
<p><a href="${escapeHtml(i.url)}">Approve or decline</a></p>
<p style="color:#666;font-size:12px">Keep this email: the same link lets you withdraw your approval later. If you don’t know ${escapeHtml(child)}, ignore it and the account is deleted after 30 days.</p>`;
  return { subject, text, html, headers: {} };
}

/** Email a parent an approval link. Only for a learner aged 13–15 without consent. */
export async function requestParentConsent(user: CurrentUser & Birth, rawParentEmail: string, now = new Date()) {
  const to = rawParentEmail.trim().toLowerCase();
  if ((await consentState(user, now)) !== 'parent') throw new HttpError(409, 'This account doesn’t need a parent’s approval');
  if (to === user.email.toLowerCase()) throw new HttpError(400, 'Use your parent or guardian’s own email address');
  const [{ n }] = (await db
    .select({ n: count() })
    .from(schema.consents)
    .where(and(eq(schema.consents.userId, user.id), eq(schema.consents.kind, 'parent'), gte(schema.consents.createdAt, new Date(now.getTime() - DAY))))) as [
    { n: number },
  ];
  if (n >= REQUESTS_PER_DAY) throw new HttpError(429, 'That’s enough emails for today. Try again tomorrow.');

  const token = randomBytes(32).toString('base64url');
  const [row] = await db
    .insert(schema.consents)
    .values({
      userId: user.id,
      kind: 'parent',
      parentEmail: to,
      tokenHash: hash(token),
      expiresAt: new Date(now.getTime() + PARENT_LINK_DAYS * DAY),
      noticeVersion: NOTICE_VERSION,
    })
    .returning({ id: schema.consents.id });
  const base = appUrl().replace(/\/+$/, '');
  const url = `${base}/consent/parent?token=${encodeURIComponent(token)}`;
  const sent = await sendMail(to, parentEmail({ childName: user.name, url, privacyUrl: `${base}/privacy` }));
  if (!sent.ok) {
    await db.delete(schema.consents).where(eq(schema.consents.id, row!.id));
    throw new HttpError(502, 'We couldn’t send the email. Check the address and try again.');
  }
  // Without a mail provider nothing is sent; in development show the link so the flow can be tried.
  if (mailProvider() === 'log' && process.env.NODE_ENV !== 'production') console.info(`[consent:log] parent link: ${url}`);
  return { sentTo: to.replace(/(?<=.).+(?=@)/, '…') };
}

/** The learner's latest parent request, for their waiting page. */
export async function latestParentRequest(userId: string) {
  const [r] = await db
    .select({ email: schema.consents.parentEmail, status: schema.consents.status, createdAt: schema.consents.createdAt })
    .from(schema.consents)
    .where(and(eq(schema.consents.userId, userId), eq(schema.consents.kind, 'parent')))
    .orderBy(desc(schema.consents.createdAt))
    .limit(1);
  return r ? { ...r, email: r.email?.replace(/(?<=.).+(?=@)/, '…') ?? null } : null;
}

async function byToken(token: string) {
  if (!token || token.length > 200) return null;
  const [row] = await db
    .select({ c: schema.consents, name: schema.users.name })
    .from(schema.consents)
    .innerJoin(schema.users, eq(schema.users.id, schema.consents.userId))
    .where(and(eq(schema.consents.tokenHash, hash(token)), eq(schema.consents.kind, 'parent')));
  return row ?? null;
}

export type ParentView = { child: string; status: 'pending' | 'granted' | 'declined' | 'withdrawn'; expired: boolean };

/** What the parent's page shows: the child's first name and the request's state. Null for an unknown link. */
export async function parentConsentView(token: string, now = new Date()): Promise<ParentView | null> {
  const row = await byToken(token);
  if (!row) return null;
  const expired = row.c.status === 'pending' && !!row.c.expiresAt && row.c.expiresAt < now;
  return { child: row.name.trim().split(/\s+/)[0] || 'Your child', status: row.c.status, expired };
}

/**
 * The parent's decision. Approving works on a pending link until it expires,
 * and again after a decline or withdrawal (it is the parent's own link);
 * withdrawing works only after approval.
 */
export async function decideParentConsent(token: string, decision: 'approve' | 'decline' | 'withdraw', now = new Date()): Promise<ParentView> {
  const row = await byToken(token);
  if (!row) throw new HttpError(404, 'This link isn’t valid');
  const { status, expiresAt } = row.c;
  const expired = status === 'pending' && !!expiresAt && expiresAt < now;
  let next: ParentView['status'];
  if (decision === 'approve') {
    if (expired) throw new HttpError(410, 'This link has expired. Ask your child to send a new one.');
    next = 'granted';
  } else if (decision === 'decline') {
    if (status !== 'pending') throw new HttpError(409, 'This request was already answered');
    next = 'declined';
  } else {
    if (status !== 'granted') throw new HttpError(409, 'There is no approval to withdraw');
    next = 'withdrawn';
  }
  await db.update(schema.consents).set({ status: next, decidedAt: now, noticeVersion: NOTICE_VERSION }).where(eq(schema.consents.id, row.c.id));
  return { child: row.name.trim().split(/\s+/)[0] || 'Your child', status: next, expired: false };
}

/** A school's consent, given by a teacher for a learner joining their class (wired up in Step 51). */
export async function grantSchoolConsent(learnerId: string, teacher: CurrentUser, now = new Date(), tx: Pick<typeof db, 'insert'> = db) {
  if (teacher.role === 'learner') throw new HttpError(403, 'Not allowed');
  const [row] = await tx
    .insert(schema.consents)
    .values({ userId: learnerId, kind: 'school', status: 'granted', grantedBy: teacher.id, noticeVersion: NOTICE_VERSION, decidedAt: now })
    .returning({ id: schema.consents.id });
  return row!.id;
}
