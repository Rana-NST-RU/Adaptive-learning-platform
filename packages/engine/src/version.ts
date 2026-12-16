// ─────────────────────────────────────────────────────────────────────────────
// Engine versioning (docs/ARCHITECTURE.md §4.21). Stored learner states and
// placement beliefs are stamped with the engine that computed them, so a
// change to a constant (a placement refit, the mastery threshold, the learning
// step) shows which learners were computed under the old one and need
// recomputing from their answers.
//
// The stamp is `<ENGINE_VERSION>.<fingerprint>`: the fingerprint is a hash of
// every constant that shapes a stored state, so changing one changes the stamp
// without anyone remembering to. Bump ENGINE_VERSION by hand when the update
// logic itself changes (a formula, not a number).
// ─────────────────────────────────────────────────────────────────────────────

import { DEFAULT_BKT } from './bkt.js';
import { ELO_TUNING } from './elo.js';
import { MASTERY_THRESHOLD, PROPAGATE_STRENGTH } from './graph.js';
import { FSRS_CONFIG } from './memory.js';
import { PLACEMENT } from './placement.js';
import { DEFAULT_BKT_PRIOR, START_ABILITY } from './update.js';

export const ENGINE_VERSION = 1;

/** Every constant a stored concept state or placement belief depends on. */
export function engineParams(): Record<string, unknown> {
  // Named after stamps were in use: listed once it leaves its original value, so naming it didn't make every learner stale.
  const startMoved = START_ABILITY.offset !== 0 || START_ABILITY.scale !== 0.5;
  return {
    DEFAULT_BKT,
    DEFAULT_BKT_PRIOR,
    ELO_TUNING,
    FSRS_CONFIG,
    MASTERY_THRESHOLD,
    PLACEMENT,
    PROPAGATE_STRENGTH,
    ...(startMoved ? { START_ABILITY } : {}),
  };
}

/** JSON with object keys sorted, so the same values always give the same text. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/** 32-bit FNV-1a, as 8 hex digits: enough to tell parameter sets apart, not a security hash. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * The version stamp for states computed now. `extra` adds the app's own
 * constants that shape states (its self-rating priors, for example).
 */
export function engineStamp(extra: Record<string, unknown> = {}): string {
  return `${ENGINE_VERSION}.${fnv1a(stableJson({ ...engineParams(), extra }))}`;
}
