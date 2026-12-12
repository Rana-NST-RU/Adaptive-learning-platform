// Exact-match answer checking for open formats (short answers). No imports,
// so the seed lint, the Author's rules and the evals can use it outside the
// server runtime; the Grader (grader.ts) re-exports it.

/** The parts of an item the exact-match rule needs. */
export interface AnswerKey {
  answer: string;
  acceptable: string[];
}

const SUPERSCRIPTS: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', ⁿ: 'n' };

/** Lower-case, superscripts and math signs as ASCII (so O(n²) = O(n^2) ≠ O(n³), and 2ⁿ = 2^n), everything else but notation as spaces. */
export const normaliseAnswer = (s: string) =>
  s
    .toLowerCase()
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]+/g, (m) => `^${[...m].map((c) => SUPERSCRIPTS[c]).join('')}`)
    .replace(/[−–]/g, '-')
    .replace(/×/g, '*')
    .replace(/[^a-z0-9()+*/^.-]+/g, ' ')
    .trim();

/** The exact-match rule for open formats: the reference or an accepted alternative, after normalising. */
export function matchesByRule(item: AnswerKey, response: string): boolean {
  const r = normaliseAnswer(response);
  return [item.answer, ...item.acceptable].some((a) => normaliseAnswer(a) === r);
}

/**
 * Does `text` contain the (normalised) answer as whole tokens? Sentence-ending
 * dots are ignored ("it is O(n²)." contains "o(n^2)"); decimals keep theirs.
 */
export function containsAnswer(text: string, normalisedAnswer: string): boolean {
  if (!normalisedAnswer) return false;
  const t = normaliseAnswer(text).replace(/\.+(?=\s|$)/g, ' ');
  return ` ${t} `.replace(/\s+/g, ' ').includes(` ${normalisedAnswer} `);
}
