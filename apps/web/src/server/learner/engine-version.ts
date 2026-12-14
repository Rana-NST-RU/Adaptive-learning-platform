// The app's engine stamp (docs/ARCHITECTURE.md §4.21): the engine's own
// constants plus the app constants that shape stored states. Kept free of DB
// imports so repo.ts, placement.ts and the migration can all use it.

import { engineStamp } from '@alp/engine';

/** Starting pKnown by self-rated level 1–5 (repo.ts priorFor). */
export const SELF_RATED_PRIORS = [0.1, 0.15, 0.25, 0.4, 0.55] as const;
/**
 * Learners who say they are completely new skip placement: the default start
 * already fits them (eval:placement, novice archetype), and ten questions they
 * can't answer is a poor first session.
 */
export const PLACEMENT_MIN_LEVEL = 2;
/** Courses this small are quicker to learn than to place. */
export const PLACEMENT_MIN_CONCEPTS = 3;

export const ENGINE_STAMP = engineStamp({ SELF_RATED_PRIORS, PLACEMENT_MIN_LEVEL, PLACEMENT_MIN_CONCEPTS });
