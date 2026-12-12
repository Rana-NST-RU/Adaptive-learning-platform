// Lint for the hand-written seed bank. A wrong MCQ answer is a free diagnosis
// only if the distractor's tag names the misconception that leads to it, so the
// tags are checked structurally here (the Verifier audits their meaning; see
// docs/EVALS.md, "Seed bank check").

import { describe, expect, it } from 'vitest';
import { DSA_CONCEPTS, isChoiceItem, isShortItem } from './dsa';
import { PROB_CONCEPTS } from './probability';
import { renderTex } from '../../../lib/md';
import { containsAnswer, normaliseAnswer, numericValue, matchesByRule } from '../../agents/answers';

/** Both seed courses (Probability Foundations since Step 48). */
const CONCEPTS = [...DSA_CONCEPTS, ...PROB_CONCEPTS];

/**
 * Misconceptions that no distractor carries, on purpose: each is the bug the
 * item's correct answer names (spot the infinite loop, the missing visited set,
 * why merge sort isn't DP), so a learner holding it picks another option.
 */
const ANSWER_ONLY = new Set(['bs-infinite-loop', 'graph-no-visited', 'dp-no-overlap']);

describe('seed bank', () => {
  const all = CONCEPTS.flatMap((c) => c.misconceptions.map((m) => m.id));

  it('has globally unique misconception ids', () => {
    expect(new Set(all).size).toBe(all.length);
  });

  for (const c of CONCEPTS) {
    describe(c.slug, () => {
      const catalogue = new Set(c.misconceptions.map((m) => m.id));

      it('tags every distractor with a misconception from its own catalogue, with feedback', () => {
        for (const item of c.items.filter(isChoiceItem)) {
          expect(item.options.filter((o) => o[1] === null), item.stem).toHaveLength(1);
          expect(new Set(item.options.map((o) => o[0])).size, item.stem).toBe(item.options.length);
          for (const [text, tag, feedback] of item.options) {
            if (tag === null) continue;
            expect(catalogue.has(tag), `${c.slug}: "${text}" → ${tag}`).toBe(true);
            expect(feedback?.trim(), `${c.slug}: "${text}" has no feedback`).toBeTruthy();
          }
        }
      });

      it('gives short answers distinct spellings and hints that never state the answer (Step 40)', () => {
        for (const item of c.items) {
          if (!isShortItem(item)) continue;
          const spellings = [item.answer, ...(item.acceptable ?? [])].map(normaliseAnswer);
          expect(spellings.every(Boolean), item.stem).toBe(true);
          expect(new Set(spellings).size, `${c.slug}: redundant acceptable spelling in "${item.stem}"`).toBe(spellings.length);
          for (const h of item.hints) expect(containsAnswer(h, spellings[0]!), `${c.slug}: hint gives away "${item.answer}"`).toBe(false);
        }
      });

      it('has at least six items, two of them short answers (Step 40)', () => {
        expect(c.items.length).toBeGreaterThanOrEqual(6);
        expect(c.items.filter(isShortItem).length).toBeGreaterThanOrEqual(2);
      });

      it('uses every catalogue entry on some distractor (except answer-only ones)', () => {
        const used = new Set(c.items.filter(isChoiceItem).flatMap((i) => i.options.map((o) => o[1])));
        const unused = c.misconceptions.map((m) => m.id).filter((id) => !used.has(id) && !ANSWER_ONLY.has(id));
        expect(unused).toEqual([]);
      });
    });
  }

  it('has globally unique concept slugs', () => {
    expect(new Set(CONCEPTS.map((c) => c.slug)).size).toBe(CONCEPTS.length);
  });

  describe('probability (Step 48)', () => {
    const texts = PROB_CONCEPTS.flatMap((c) => [
      c.lesson,
      c.summary,
      ...c.objectives,
      ...c.misconceptions.map((m) => m.description),
      ...c.items.flatMap((i) => [i.stem, i.explanation, ...i.hints, ...(isChoiceItem(i) ? i.options.flatMap((o) => [o[0], o[2] ?? '']) : [])]),
    ]);

    it('writes math that KaTeX renders, with balanced $ delimiters', () => {
      for (const t of texts) {
        expect((t.match(/\$/g) ?? []).length % 2, t).toBe(0);
        for (const [, tex] of t.matchAll(/\$([^$]+)\$/g)) expect(renderTex(tex!, false), tex).not.toContain('katex-error');
      }
    });

    it('gives numeric short answers that the number rule accepts in other forms', () => {
      for (const item of PROB_CONCEPTS.flatMap((c) => c.items).filter(isShortItem)) {
        const n = numericValue(item.answer);
        expect(n, item.stem).not.toBeNull();
        const key = { answer: item.answer, acceptable: item.acceptable ?? [] };
        expect(matchesByRule(key, String(n!.value)), item.stem).toBe(true);
      }
    });
  });

  it('keeps the answer-only list honest', () => {
    for (const id of ANSWER_ONLY) {
      expect(all).toContain(id);
      expect(CONCEPTS.some((c) => c.items.filter(isChoiceItem).some((i) => i.options.some((o) => o[1] === id)))).toBe(false);
    }
  });
});
