import 'server-only';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { db, schema } from './db';
import { consentState, type ConsentState } from './privacy/state';

const COOKIE = 'alp_session';
/** A session ends 30 days after sign-in, or after 14 days without a visit (Phase J). */
export const SESSION_MAX_AGE_S = 60 * 60 * 24 * 30;
export const SESSION_IDLE_MS = 14 * 86_400_000;
/** last_seen_at is written at most this often, not on every request. */
const TOUCH_MS = 60 * 60_000;

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s === 'change-me') throw new Error('AUTH_SECRET is not set (see .env.example)');
  return new TextEncoder().encode(s);
}

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, 12);
}

export async function verifyPassword(pw: string, hash: string) {
  return bcrypt.compare(pw, hash);
}

/** Sign in: a session row, and a cookie whose JWT names it. Returns the session id. */
export async function startUserSession(userId: string, opts: { userAgent?: string | null } = {}) {
  const now = new Date();
  const [row] = await db
    .insert(schema.authSessions)
    .values({ userId, userAgent: opts.userAgent?.slice(0, 200) ?? null, lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_MAX_AGE_S * 1000) })
    .returning({ id: schema.authSessions.id });
  const token = await new SignJWT({ sub: userId, sid: row!.id })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE_S}s`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE_S,
  });
  return row!.id;
}

/** The session id in this request's cookie, if its JWT is valid (the row may still be revoked). */
export async function currentSessionId(): Promise<string | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    return typeof payload.sid === 'string' ? payload.sid : null;
  } catch {
    return null;
  }
}

/** Sign out this browser: revoke its session and drop the cookie. */
export async function endUserSession() {
  const sid = await currentSessionId();
  if (sid) await db.update(schema.authSessions).set({ revokedAt: new Date() }).where(and(eq(schema.authSessions.id, sid), isNull(schema.authSessions.revokedAt)));
  (await cookies()).delete(COOKIE);
}

/** Revoke all of a user's live sessions, except `keep` (the current browser) when given. Returns how many ended. */
export async function revokeSessions(userId: string, keep?: string | null) {
  const rows = await db
    .update(schema.authSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(schema.authSessions.userId, userId), isNull(schema.authSessions.revokedAt), keep ? ne(schema.authSessions.id, keep) : undefined))
    .returning({ id: schema.authSessions.id });
  return rows.length;
}

export type CurrentUser = {
  id: string;
  email: string;
  name: string;
  role: 'learner' | 'teacher' | 'admin';
  birthYear: number | null;
  birthMonth: number | null;
  /** 'ok', or whose consent an under-16 still needs (Step 50). */
  consent: ConsentState;
  /** Whether the owner confirmed the email address (Phase J). */
  emailVerified: boolean;
};

export async function getUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    if (!payload.sub || typeof payload.sid !== 'string') return null; // cookies from before Phase J name no session
    const [row] = await db
      .select({ u: schema.users, s: schema.authSessions })
      .from(schema.authSessions)
      .innerJoin(schema.users, eq(schema.users.id, schema.authSessions.userId))
      .where(and(eq(schema.authSessions.id, payload.sid), eq(schema.authSessions.userId, payload.sub)));
    const now = Date.now();
    if (!row || row.s.revokedAt || row.s.expiresAt.getTime() <= now || now - row.s.lastSeenAt.getTime() > SESSION_IDLE_MS) return null;
    if (now - row.s.lastSeenAt.getTime() > TOUCH_MS) await db.update(schema.authSessions).set({ lastSeenAt: new Date(now) }).where(eq(schema.authSessions.id, row.s.id));
    const u = row.u;
    const user = { id: u.id, email: u.email, name: u.name, role: u.role, birthYear: u.birthYear, birthMonth: u.birthMonth };
    return { ...user, consent: await consentState(user), emailVerified: u.emailVerifiedAt !== null };
  } catch {
    return null;
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The signed-in user, or 401. An under-16 waiting for consent gets 403 unless
 * the route passes `pendingOk` (signing out, asking for consent, and
 * downloading or deleting their data).
 */
export async function requireUser({ pendingOk = false }: { pendingOk?: boolean } = {}): Promise<CurrentUser> {
  const u = await getUser();
  if (!u) throw new HttpError(401, 'Not signed in');
  if (u.consent !== 'ok' && !pendingOk) throw new HttpError(403, 'Your account needs approval from a parent or your school first');
  return u;
}
