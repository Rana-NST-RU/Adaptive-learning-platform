// Age and the consent it requires (Step 50). Pure, no imports, so pages,
// routes and tests share it. Only the birth month and year are stored, so the
// age is the lowest it could be: in the birth month the birthday may not have
// come yet.

/** Under this age a learner needs consent: one rule everywhere (COPPA is 13; GDPR lets countries pick 13–16). */
export const CONSENT_AGE = 16;
/** Under this age only a school can consent (COPPA: an emailed parental yes isn't enough when data goes to AI providers). */
export const SCHOOL_ONLY_AGE = 13;
/** Teachers and admins must be adults. */
export const STAFF_AGE = 18;
/** Unapproved accounts of under-16s are deleted after this many days. */
export const PENDING_ACCOUNT_DAYS = 30;
/** Tutor chats and agent inputs/outputs are deleted after this many days. */
export const CHAT_RETENTION_DAYS = 180;
/** The assistants' memory notes about a learner are deleted this many days after they were written (Phase J). */
export const MEMORY_RETENTION_DAYS = 365;
/** Backups are deleted after this many days (ops/backup.sh BACKUP_KEEP_DAYS, and the host's backup setting). */
export const BACKUP_RETENTION_DAYS = 30;
/** A parent's approval link works for this many days. */
export const PARENT_LINK_DAYS = 14;

export interface Birth {
  birthYear: number | null;
  birthMonth: number | null;
}

/** Completed years at `now` (UTC), or null when the birth date wasn't asked (accounts from before Step 50). */
export function ageAt(b: Birth, now: Date): number | null {
  if (b.birthYear == null || b.birthMonth == null) return null;
  const month = now.getUTCMonth() + 1;
  return now.getUTCFullYear() - b.birthYear - (month <= b.birthMonth ? 1 : 0);
}

/** Whose consent this learner needs, if any. */
export function consentNeeded(b: Birth, now: Date): 'parent' | 'school' | null {
  const age = ageAt(b, now);
  if (age === null || age >= CONSENT_AGE) return null;
  return age < SCHOOL_ONLY_AGE ? 'school' : 'parent';
}

/** Does a granted consent of this kind cover the learner? A parent's consent never covers an under-13. */
export const consentCovers = (kind: 'parent' | 'school', needed: 'parent' | 'school') => kind === 'school' || needed === 'parent';
