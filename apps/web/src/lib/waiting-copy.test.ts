import { describe, expect, it } from 'vitest';
import { waitingCopy } from './waiting-copy';

describe('waitingCopy', () => {
  it('promises a short wait only while questions are actually being written', () => {
    expect(waitingCopy('writing', 'Branching')[0]).toBe('Your questions for Branching are being written and checked');
    expect(waitingCopy(undefined, 'Branching')[1]).toMatch(/under a minute/);
  });

  it('is honest when the last attempt failed', () => {
    const [head, body] = waitingCopy('delayed', 'Branching');
    expect(head).toBe('We couldn’t write your questions for Branching just now');
    expect(body).not.toMatch(/under a minute/);
    expect(body).toMatch(/try again/);
  });

  it('points elsewhere when no agents are available', () => {
    expect(waitingCopy('unavailable', 'Branching').join(' ')).toMatch(/ready-made course/);
  });
});
