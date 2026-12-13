import 'server-only';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import { eq } from 'drizzle-orm';
import { db, schema } from './db';
import { consentState, type ConsentState } from './privacy/state';

const COOKIE = 'alp_session';
const MAX_AGE_S = 60 * 60 * 24 * 30;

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

export async function startUserSession(userId: string) {
  const token = await new SignJWT({ sub: userId })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_S}s`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: MAX_AGE_S,
  });
}

export async function endUserSession() {
  (await cookies()).delete(COOKIE);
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
};

export async function getUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    if (!payload.sub) return null;
    const u = await db.query.users.findFirst({ where: eq(schema.users.id, payload.sub) });
    if (!u) return null;
    const user = { id: u.id, email: u.email, name: u.name, role: u.role, birthYear: u.birthYear, birthMonth: u.birthMonth };
    return { ...user, consent: await consentState(user) };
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
