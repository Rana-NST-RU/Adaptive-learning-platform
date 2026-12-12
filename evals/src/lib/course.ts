// The seed course a simulation runs on (Step 48): EVAL_COURSE=dsa (default) or
// probability. Each course writes its own report (sim.md, sim-probability.md),
// so checking that the engine generalises doesn't overwrite the DSA baseline.

import type { ConceptNode } from '@alp/engine';
import { DSA_CONCEPTS } from '../../../apps/web/src/server/db/seed/dsa';
import { PROB_CONCEPTS } from '../../../apps/web/src/server/db/seed/probability';

const COURSES = {
  dsa: { title: 'DSA Foundations', concepts: DSA_CONCEPTS },
  probability: { title: 'Probability Foundations', concepts: PROB_CONCEPTS },
};

const key = (process.env.EVAL_COURSE ?? 'dsa') as keyof typeof COURSES;
if (!(key in COURSES)) throw new Error(`EVAL_COURSE must be one of ${Object.keys(COURSES).join(', ')}; got "${key}"`);

export const evalCourse = {
  key,
  title: COURSES[key].title,
  concepts: COURSES[key].concepts,
  nodes: COURSES[key].concepts.map((c, i): ConceptNode => ({ id: c.slug, name: c.name, prerequisites: c.prerequisites, order: i })),
  /** Appended to the suite name, so each course has its own report. */
  suffix: key === 'dsa' ? '' : `-${key}`,
};
