import { describe, expect, it } from 'vitest';
import { placedMessage } from './placement-copy';

describe('placedMessage', () => {
  it('starts at the beginning when nothing was answered or nothing looks known', () => {
    expect(placedMessage({ asked: 0, mastered: null, concepts: null })).toMatch(/^Practice starts at the beginning of the course/);
    expect(placedMessage({ asked: 4, mastered: 0, concepts: 12 })).toMatch(/^From 4 answers, practice starts at the beginning/);
  });

  it('counts known concepts out of the course', () => {
    expect(placedMessage({ asked: 8, mastered: 3, concepts: 12 })).toMatch(/^From 8 answers, 3 of the 12 concepts look known already, so practice starts beyond them\./);
    expect(placedMessage({ asked: 6, mastered: 1, concepts: 12 })).toMatch(/1 of the 12 concepts looks known already, so practice starts beyond it\./);
    expect(placedMessage({ asked: 6, mastered: 1, concepts: null })).toMatch(/1 concept looks known already/);
  });

  it("doesn't promise anything beyond when every concept looks known", () => {
    const m = placedMessage({ asked: 6, mastered: 12, concepts: 12 });
    expect(m).toMatch(/all 12 concepts in this course look known already/);
    expect(m).not.toMatch(/beyond/);
  });
});
