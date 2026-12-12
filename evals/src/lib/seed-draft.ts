import type { DraftItem } from '../../../apps/web/src/server/agents/items/rules';
import type { SeedChoiceItem } from '../../../apps/web/src/server/db/seed/dsa';

/** A hand-written seed item in the Author's draft format, as the Verifier receives it. */
export function toDraft(it: SeedChoiceItem): DraftItem {
  return {
    stem: it.stem,
    code: it.code ?? null,
    codeLanguage: it.code ? 'python' : null,
    options: it.options.map(([text, mis, feedback]) => ({
      text,
      correct: mis === null,
      misconceptionId: mis,
      feedback: feedback ?? (mis === null ? 'Correct.' : 'Not quite.'),
    })),
    explanation: it.explanation,
    hints: [...it.hints],
    level: it.level,
    bloom: 'apply',
    citations: [],
  };
}

/** The wrong-key defect: the key and the first distractor swap places. */
export function wrongKey(d: DraftItem): DraftItem {
  const k = d.options.findIndex((o) => o.correct);
  const w = d.options.findIndex((o) => !o.correct);
  return {
    ...d,
    options: d.options.map((o, i) =>
      i === k
        ? {
            ...o,
            correct: false,
            misconceptionId: d.options[w]!.misconceptionId,
          }
        : i === w
          ? { ...o, correct: true, misconceptionId: null }
          : o,
    ),
  };
}
