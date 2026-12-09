import { describe, expect, it } from 'vitest';
import { DSA_CONCEPTS } from '../../db/seed/dsa';
import { graphShape, type ShapeNode } from './shape';

const n = (slug: string, prerequisites: string[] = [], citations: string[] = []): ShapeNode => ({ slug, prerequisites, citations });

describe('graphShape', () => {
  it('flags a straight chain', () => {
    const chain = ['a', 'b', 'c', 'd', 'e', 'f'].map((s, i, all) => n(s, i ? [all[i - 1]!] : []));
    expect(graphShape(chain)).toMatchObject({
      concepts: 6,
      edges: 5,
      entryPoints: 1,
      endPoints: 1,
      depth: 6,
      components: 1,
      chainLike: true,
    });
  });

  it('does not flag a branching graph', () => {
    const g = [n('a'), n('b', ['a']), n('c', ['a']), n('d', ['b']), n('e', ['c']), n('f', ['d', 'e'])];
    expect(graphShape(g)).toMatchObject({
      edges: 6,
      entryPoints: 1,
      endPoints: 1,
      depth: 4,
      chainLike: false,
      redundantEdges: 0,
    });
  });

  it('counts edges implied by a longer path, separate pieces and citations', () => {
    const g = [n('a', [], ['c1']), n('b', ['a']), n('c', ['a', 'b'], ['c2']), n('x'), n('y', ['x'])];
    expect(graphShape(g)).toMatchObject({
      redundantEdges: 1,
      components: 2,
      citedShare: 0.4,
      chainLike: false,
    });
  });

  it('ignores unknown prerequisites and survives a cycle', () => {
    expect(graphShape([n('a', ['ghost']), n('b', ['c']), n('c', ['b'])])).toMatchObject({ edges: 2, entryPoints: 1 });
  });

  it('describes the hand-built DSA course as branching, not a chain', () => {
    const s = graphShape(DSA_CONCEPTS.map((c) => n(c.slug, c.prerequisites)));
    expect(s.components).toBe(1);
    expect(s.chainLike).toBe(false);
    expect(s.depth).toBeLessThan(s.concepts / 2 + 1);
  });
});
