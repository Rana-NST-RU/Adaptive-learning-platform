import { describe, expect, it } from 'vitest';
import { engineParams, engineStamp, ENGINE_VERSION, stableJson, START_ABILITY } from '../src/index.js';

describe('engine version stamp', () => {
  it('is stable, ignores key order and changes with any parameter', () => {
    expect(engineStamp()).toMatch(new RegExp(`^${ENGINE_VERSION}\\.[0-9a-f]{8}$`));
    expect(engineStamp()).toBe(engineStamp());
    expect(engineStamp({ a: 1, b: [1, 2] })).toBe(engineStamp({ b: [1, 2], a: 1 }));
    expect(engineStamp({ a: 1 })).not.toBe(engineStamp({ a: 1.0001 }));
    expect(engineStamp({ a: 1 })).not.toBe(engineStamp());
    expect(stableJson({ b: { d: 1, c: null }, a: 'x' })).toBe('{"a":"x","b":{"c":null,"d":1}}');
  });

  it('covers the constants stored states depend on', () => {
    expect(Object.keys(engineParams()).sort()).toEqual([
      'DEFAULT_BKT',
      'DEFAULT_BKT_PRIOR',
      'ELO_TUNING',
      'FSRS_CONFIG',
      'MASTERY_THRESHOLD',
      'PLACEMENT',
      'PROPAGATE_STRENGTH',
    ]);
  });

  it('counts the starting ability once it moves', () => {
    const before = engineStamp();
    START_ABILITY.offset = 0.4;
    try {
      expect(engineStamp()).not.toBe(before);
    } finally {
      START_ABILITY.offset = 0;
    }
    expect(engineStamp()).toBe(before);
  });

  // Fails on purpose when an engine constant changes. Existing learners were
  // computed under the old values: run `npm run engine:migrate -w @alp/web`
  // (a dry run first), then update this stamp (ARCHITECTURE §4.21).
  it('matches the recorded stamp', () => {
    expect(engineStamp()).toBe('1.cea261d9');
  });
});
