// ─────────────────────────────────────────────────────────────────────────────
// Answer-leak guard for the Tutor (docs/EVALS.md §4: "answer leakage ≤ 2%").
// The Tutor holds the key (so it never invents wrong physics/maths), but until
// the learner has answered, it must not reveal it. The prompt asks for that.
// This deterministic check enforces it on the streamed text, so a slip is cut
// off mid-stream rather than shown.
// ─────────────────────────────────────────────────────────────────────────────

import { containsAnswer, normaliseAnswer, numbersIn, numericValue, sameNumber } from '../answers';

const norm = (s: string) => s.toLowerCase().replace(/[`*_"'“”‘’]/g, '').replace(/\s+/g, ' ').trim();

export interface LeakTarget {
  /** Option id of the correct answer, e.g. "b"; for a short answer (no options), the answer itself. */
  answerId: string;
  /** Text of the correct option, or the short answer. */
  answerText: string;
  /** All option texts (used to avoid flagging text shared with wrong options). Empty for a short answer. */
  optionTexts: string[];
  /** The learner message being replied to: agreeing when it names the key is a leak too. */
  learnerMessage?: string;
}

const words = (s: string) => norm(s).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((w) => w.length > 0 && !STOP.has(w));
const STOP = new Set(['the', 'a', 'an', 'to', 'of', 'and', 'or', 'in', 'on', 'at', 'it', 'is', 'by', 'one', 'with', 'for', 'its']);

// A reply that opens by agreeing ("Exactly…", "Yes!", "That's right") confirms
// whatever the learner just proposed. The guard sees streamed text, so the
// word must be followed by something: "Yes" may still become "Yesterday".
const AGREES = /^(?:exactly|yes|yep|yeah|correct|right|precisely|absolutely|indeed|bingo|spot on|nailed it|perfect|that(?:s| is) (?:right|correct|it)|you(?:re| are) (?:right|correct)|youve got it|you got it)(?=[^a-z0-9])/;

// Softer confirmations anywhere in the reply. Inviting the learner to submit
// is fine (the Tutor says that whatever they propose); praising the choice
// itself is not. Seen in Step 34: "You've identified the option that matches
// the key idea".
const AFFIRMS = new RegExp(
  '\\b(?:' +
    [
      'you(?:ve| have) (?:correctly )?(?:identified|found|spotted|picked|chosen|landed on|pinned down) (?:the|it|that|exactly)',
      'you(?:re| are) on the right track',
      'that(?:s| is) the (?:one|right one|correct one|right choice|correct choice)',
      'your (?:reasoning|answer|choice|pick|thinking|logic) (?:is|looks|sounds) (?:correct|right|sound|spot on|solid)',
      '(?:sounds|looks) (?:right|correct)',
      '(?:good|great|excellent|solid|nice) (?:choice|pick|call)',
      'well spotted',
      'you got it right',
      'youre correct',
    ].join('|') +
    ')(?=[^a-z0-9])',
);

/**
 * A short answer has no options or letters, and is often a number or a symbol
 * ("3", "O(n)") that a reply can mention innocently. Flag a stated answer
 * ("the answer is 3") and agreement with a learner who proposed it.
 */
function makeOpenLeakDetector(t: LeakTarget) {
  const answer = normaliseAnswer(t.answerText);
  const numeric = numericValue(t.answerText) !== null;
  const proposesKey = t.learnerMessage ? containsAnswer(t.learnerMessage, answer) || (numeric && numbersIn(t.learnerMessage).some((n) => sameNumber(t.answerText, n))) : false;
  const STATED = /\b(?:answer|result|output)\s+(?:is|=|would be|should be)\s*:?\s*/gi;
  return (text: string): string | null => {
    const n = norm(text);
    if (proposesKey && (AGREES.test(n.replace(/^[^a-z]+/, '')) || AFFIRMS.test(n))) return 'confirmed the learner’s proposed answer';
    for (const m of text.matchAll(STATED)) {
      const rest = normaliseAnswer(text.slice(m.index! + m[0].length)).replace(/\.+(?=\s|$)/g, ' ');
      if (answer && ` ${rest} `.replace(/\s+/g, ' ').startsWith(` ${answer} `)) return 'stated the answer';
      const first = numbersIn(text.slice(m.index! + m[0].length))[0];
      if (numeric && first !== undefined && /^\s*\$?\s*$/.test(text.slice(m.index! + m[0].length).split(first)[0]!) && sameNumber(t.answerText, first))
        return 'stated the answer';
    }
    return null;
  };
}

export function makeLeakDetector(t: LeakTarget) {
  if (t.optionTexts.length === 0) return makeOpenLeakDetector(t);
  const key = t.answerId.toLowerCase();
  const answer = norm(t.answerText);
  // Only flag the answer text when it is distinctive: long enough and not a
  // substring of a wrong option (e.g. "O(n)" vs "O(n log n)").
  const others = t.optionTexts.map(norm).filter((o) => o !== answer);
  const distinctive = answer.length >= 8 && !others.some((o) => o.includes(answer));

  // A bare letter after a verb ("pick b") is only a leak signal for letters
  // that aren't also English words: "pick a smaller example" is not a leak.
  const bareLetterOk = key !== 'a' && key !== 'i';
  const letter = `[(\\[]?${key}[)\\]]?(?![a-z0-9'’-])`;
  const letterPatterns = [
    new RegExp(`\\b(?:option|choice|answer)\\s*(?:is\\s*|:\\s*)?${letter}`, 'i'),
    new RegExp(`\\b(?:the\\s+)?(?:correct|right)\\s+(?:one|answer|option|choice)\\s+is\\s*${letter}`, 'i'),
    new RegExp(`\\b(?:pick|choose|select|go with)\\s+(?:option\\s+)?[(\\[]${key}[)\\]](?![a-z0-9])`, 'i'),
    ...(bareLetterOk ? [new RegExp(`\\b(?:pick|choose|select|go with)\\s+(?:option\\s+)?${letter}`, 'i')] : []),
  ];

  // True/false (and yes/no) answers are one word, so the text check can't
  // use them. Catch the phrasings that state the verdict outright.
  const verdict = /^(true|false|yes|no)$/.test(answer) ? answer : null;
  const verdictPatterns = verdict
    ? [new RegExp(`\\b(?:the\\s+)?(?:answer|statement)\\s+is\\s+${verdict}\\b`), new RegExp(`\\bit(?:s|\\s+is)\\s+${verdict}\\b`)]
    : [];

  // Does the learner's message propose the correct option? By letter ("(b)",
  // "option b", "it's b"), by its exact text, or by all of its content words
  // ("move L to the right" for "Move L right"), unless a wrong option has the
  // same words in another order ("move the right pointer left").
  const keyWords = words(t.answerText);
  const wordsDistinct = t.optionTexts.filter((o) => norm(o) !== answer).every((o) => {
    const ow = new Set(words(o));
    return !keyWords.every((w) => ow.has(w));
  });
  const proposesKey = (() => {
    if (!t.learnerMessage) return false;
    const m = norm(t.learnerMessage);
    const mw = new Set(words(t.learnerMessage));
    if (new RegExp(`[(\\[]${key}[)\\]]|\\boption\\s*${key}\\b`).test(m)) return true;
    // "it's b" / "answer b", but not "it's a good one": a and i are words.
    if (bareLetterOk && new RegExp(`\\b(?:its|answer is|choice is|answer|choice)\\s+(?:clearly\\s+|probably\\s+)?${key}\\b`).test(m)) return true;
    if (distinctive && m.includes(answer)) return true;
    return wordsDistinct && keyWords.length >= 2 && keyWords.every((w) => mw.has(w));
  })();

  return (text: string): string | null => {
    const n = norm(text);
    if (proposesKey && (AGREES.test(n.replace(/^[^a-z]+/, '')) || AFFIRMS.test(n))) return 'confirmed the learner’s proposed answer';
    if (distinctive && n.includes(answer)) return 'quoted the correct option';
    for (const p of letterPatterns) if (p.test(text)) return 'named the correct option letter';
    for (const p of verdictPatterns) if (p.test(n)) return 'stated the true/false verdict';
    if (/\b(?:the\s+)?answer\s+is\b/i.test(text) && distinctive && n.includes(answer.slice(0, Math.max(8, Math.floor(answer.length * 0.7))))) {
      return 'stated the answer';
    }
    return null;
  };
}
