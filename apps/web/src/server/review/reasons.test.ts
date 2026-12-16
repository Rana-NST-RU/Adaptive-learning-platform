import { describe, expect, it } from 'vitest';
import { DEAD_DISTRACTOR_ANSWERS, MIN_ANSWERS, reasonText, reviewReasons, type ReviewableItem } from './reasons';

const item = (over: Partial<ReviewableItem> = {}): ReviewableItem => ({
  status: 'active',
  source: 'seed',
  format: 'mcq',
  options: ['a', 'b', 'c', 'd'].map((id) => ({ id, text: `Option ${id}` })),
  answer: 'a',
  difficulty: 0,
  authoredLevel: 3,
  timesServed: 0,
  verifierNotes: null,
  reviewedAt: null,
  ...over,
});
const none = { answers: 0, picks: {} };
const kinds = (i: ReviewableItem, s = none) => reviewReasons(i, s).map((r) => r.kind);

describe('review reasons', () => {
  it('leaves a ready-made question that plays as written alone', () => {
    expect(kinds(item())).toEqual([]);
  });

  it('queues flagged and rejected questions, and never retired ones', () => {
    expect(kinds(item({ status: 'flagged' }))).toEqual(['flagged']);
    const withdrawn = reviewReasons(item({ status: 'flagged', verifierNotes: 'issue: wordy\nwithdrawn: the key may be wrong' }), none);
    expect(withdrawn.map(reasonText)).toEqual(['Taken out of use: the key may be wrong']);
    expect(kinds(item({ status: 'rejected', verifierNotes: 'REJECTED: audit: key incorrect' }))).toEqual(['rejected']);
    expect(kinds(item({ status: 'retired', source: 'agent' }))).toEqual([]);
  });

  it('queues the Author’s questions until a person reviews them, and notes the Verifier’s doubts', () => {
    expect(kinds(item({ source: 'agent', verifierNotes: 'ACCEPTED: blind solve matched key; audit passed' }))).toEqual(['unreviewed']);
    expect(kinds(item({ source: 'agent', verifierNotes: 'ACCEPTED: blind solve matched key\nambiguity: "array" could mean list' }))).toEqual([
      'unreviewed',
      'doubts',
    ]);
    expect(kinds(item({ source: 'agent', verifierNotes: 'ACCEPTED after repair (explanation): …', reviewedAt: new Date() }))).toEqual([]);
  });

  it('flags a difficulty drift of about a level once enough learners have answered', () => {
    expect(kinds(item({ difficulty: 1.2, timesServed: MIN_ANSWERS - 1 }))).toEqual([]);
    const drift = reviewReasons(item({ difficulty: 1.2, timesServed: MIN_ANSWERS }), none);
    expect(drift).toEqual([{ kind: 'drift', written: 3, plays: 4 }]);
    expect(reasonText(drift[0]!)).toBe('Written as level 3, plays like level 4');
    expect(kinds(item({ difficulty: 0.5, timesServed: 100 }))).toEqual([]);
  });

  it('flags a wrong option nobody picks, but only with enough answers and not on true/false', () => {
    const picks = { a: 20, b: 6, c: 4 };
    expect(kinds(item(), { answers: DEAD_DISTRACTOR_ANSWERS - 1, picks })).toEqual([]);
    const dead = reviewReasons(item(), { answers: DEAD_DISTRACTOR_ANSWERS, picks });
    expect(dead).toEqual([{ kind: 'dead_distractor', option: 'Option d' }]);
    expect(reasonText(dead[0]!)).toBe('Nobody picks “Option d”');
    const tf = item({
      format: 'true_false',
      options: [
        { id: 'a', text: 'True' },
        { id: 'b', text: 'False' },
      ],
    });
    expect(kinds(tf, { answers: 50, picks: { a: 50 } })).toEqual([]);
  });
});
