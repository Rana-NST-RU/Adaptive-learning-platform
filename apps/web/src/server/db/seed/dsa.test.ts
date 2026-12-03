// Lint for the hand-written seed bank. A wrong MCQ answer is a free diagnosis
// only if the distractor's tag names the misconception that leads to it, so the
// tags are checked structurally here (the Verifier audits their meaning; see
// docs/EVALS.md, "Seed bank check").

import { describe, expect, it } from 'vitest';
import { DSA_CONCEPTS } from './dsa';

/**
 * Misconceptions that no distractor carries, on purpose: each is the bug the
 * item's correct answer names (spot the infinite loop, the missing visited set,
 * why merge sort isn't DP), so a learner holding it picks another option.
 */
const ANSWER_ONLY = new Set(['bs-infinite-loop', 'graph-no-visited', 'dp-no-overlap']);

describe('seed bank', () => {
  const all = DSA_CONCEPTS.flatMap((c) => c.misconceptions.map((m) => m.id));

  it('has globally unique misconception ids', () => {
    expect(new Set(all).size).toBe(all.length);
  });

  for (const c of DSA_CONCEPTS) {
    describe(c.slug, () => {
      const catalogue = new Set(c.misconceptions.map((m) => m.id));

      it('tags every distractor with a misconception from its own catalogue, with feedback', () => {
        for (const item of c.items) {
          expect(item.options.filter((o) => o[1] === null), item.stem).toHaveLength(1);
          expect(new Set(item.options.map((o) => o[0])).size, item.stem).toBe(item.options.length);
          for (const [text, tag, feedback] of item.options) {
            if (tag === null) continue;
            expect(catalogue.has(tag), `${c.slug}: "${text}" → ${tag}`).toBe(true);
            expect(feedback?.trim(), `${c.slug}: "${text}" has no feedback`).toBeTruthy();
          }
        }
      });

      it('uses every catalogue entry on some distractor (except answer-only ones)', () => {
        const used = new Set(c.items.flatMap((i) => i.options.map((o) => o[1])));
        const unused = c.misconceptions.map((m) => m.id).filter((id) => !used.has(id) && !ANSWER_ONLY.has(id));
        expect(unused).toEqual([]);
      });
    });
  }

  it('keeps the answer-only list honest', () => {
    for (const id of ANSWER_ONLY) {
      expect(all).toContain(id);
      expect(DSA_CONCEPTS.some((c) => c.items.some((i) => i.options.some((o) => o[1] === id)))).toBe(false);
    }
  });
});
