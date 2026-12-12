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

/**
 * A number written as an integer, decimal, fraction (`3/8`, `\frac{3}{8}`),
 * percentage (`37.5%`) or in `$…$`, with the rounding its digits imply:
 * "0.17" means anything that rounds to 0.17 (±0.005). Null if it isn't one.
 */
export function numericValue(s: string): { value: number; tolerance: number; significant: number; exact: boolean } | null {
  const t = s
    .trim()
    .replace(/^\$+|\$+$/g, '')
    .replace(/\\[dt]?frac\s*\{\s*([^{}]+?)\s*\}\s*\{\s*([^{}]+?)\s*\}/g, '$1/$2')
    .replace(/[−–]/g, '-')
    .replace(/\s+/g, '');
  const frac = /^(-?\d+)\/(\d+)$/.exec(t);
  if (frac) {
    const d = Number(frac[2]);
    return d === 0 ? null : { value: Number(frac[1]) / d, tolerance: 0, significant: Infinity, exact: true };
  }
  const dec = /^(-?)(\d*)(?:\.(\d+))?(%?)$/.exec(t);
  if (!dec || (!dec[2] && !dec[3])) return null;
  const decimals = dec[3]?.length ?? 0;
  const pct = dec[4] === '%' ? 100 : 1;
  const value = Number(`${dec[1]}${dec[2] || '0'}.${dec[3] ?? '0'}`) / pct;
  const digits = `${dec[2]}${dec[3] ?? ''}`.replace(/^0+/, '');
  return { value, tolerance: (0.5 * 10 ** -decimals) / pct, significant: digits.length, exact: false };
}

/**
 * Same number? A written-out value matches when the reference rounds to it at
 * the learner's precision, with at least 2 significant digits (so 0.17 and
 * 16.7% match 1/6, 0.2 doesn't). Whole-number references need the exact
 * number: counts can't be rounded.
 */
export function sameNumber(reference: string, response: string): boolean {
  const a = numericValue(reference);
  const r = numericValue(response);
  if (!a || !r) return false;
  if (Math.abs(a.value - r.value) <= 1e-12 * Math.max(1, Math.abs(a.value))) return true;
  if (r.exact || Number.isInteger(a.value)) return false;
  return r.significant >= 2 && Math.abs(a.value - r.value) <= r.tolerance + 1e-12;
}

/** Numbers written as decimals, fractions, percentages or `\\frac{a}{b}` (Step 48), in the order they appear. */
const NUMBER = /\\[dt]?frac\s*\{[^{}]+\}\s*\{[^{}]+\}|-?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?%?|-?\.\d+%?/g;
export const numbersIn = (text: string) => [...text.matchAll(NUMBER)].map((m) => m[0]);

/** Exactly the same number (no rounding): 1/2, 0.5, 50% and $\\frac{1}{2}$ are; 0.38 and 3/8 aren't. */
export function equalNumbers(a: string, b: string): boolean {
  const x = numericValue(a);
  const y = numericValue(b);
  return !!x && !!y && Math.abs(x.value - y.value) <= 1e-12 * Math.max(1, Math.abs(x.value));
}

/** The rule for open formats: the reference or an accepted alternative, after normalising, or the same number (Step 48). */
export function matchesByRule(item: AnswerKey, response: string): boolean {
  const r = normaliseAnswer(response);
  return [item.answer, ...item.acceptable].some((a) => normaliseAnswer(a) === r || sameNumber(a, response));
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
