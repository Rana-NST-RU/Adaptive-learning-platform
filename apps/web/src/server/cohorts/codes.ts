// Class join codes (Step 51). Pure, so they can be unit-tested.
import { randomBytes } from 'node:crypto';

/** 32 letters and digits without I, O, 0 or 1; 256 is a multiple of 32, so every byte maps evenly. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

/** A fresh join code: 8 characters, 40 bits. */
export function newJoinCode() {
  return [...randomBytes(CODE_LENGTH)].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}
/** What the learner typed, in the stored form: case, spaces and dashes ignored. */
export const normaliseCode = (code: string) => code.toUpperCase().replace(/[\s-]/g, '');
/** How a code is shown: ABCD-EFGH. */
export const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
