// ─────────────────────────────────────────────────────────────────────────────
// Shape of a curriculum's prerequisite graph (pure, no I/O). Validity (DAG,
// size, slugs) is enforced by rules.ts; this measures how the graph is built:
// a straight chain leaves the platform nothing to interleave and makes every
// concept wait on the one before (Step 34: 10 photosynthesis concepts in a
// line). Used by the Architect's submit check and by eval:architect.
// ─────────────────────────────────────────────────────────────────────────────

export interface ShapeNode {
  slug: string;
  prerequisites: string[];
  citations?: string[];
}

export interface GraphShape {
  concepts: number;
  edges: number;
  /** Concepts with no prerequisites. */
  entryPoints: number;
  /** Concepts nothing else needs. */
  endPoints: number;
  /** Concepts on the longest prerequisite path. */
  depth: number;
  /** Weakly connected pieces; 1 means every concept is linked to the rest. */
  components: number;
  /** Edges implied by a longer path (a → c when a → b → c). Harmless, but noise. */
  redundantEdges: number;
  /** Every concept (or all but one) on one path. */
  chainLike: boolean;
  /** Share of concepts citing at least one source chunk. */
  citedShare: number;
}

export function graphShape(nodes: ShapeNode[]): GraphShape {
  const slugs = new Set(nodes.map((n) => n.slug));
  const prereqs = new Map(nodes.map((n) => [n.slug, n.prerequisites.filter((p) => slugs.has(p) && p !== n.slug)]));
  const edges = [...prereqs.values()].reduce((s, p) => s + p.length, 0);
  const needed = new Set([...prereqs.values()].flat());

  // Longest path ending at each concept (memoised; the input is a DAG).
  const longest = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (s: string): number => {
    const known = longest.get(s);
    if (known !== undefined) return known;
    if (visiting.has(s)) return 0; // a cycle: rules.ts rejects these; don't loop
    visiting.add(s);
    const d = 1 + Math.max(0, ...prereqs.get(s)!.map(depthOf));
    visiting.delete(s);
    longest.set(s, d);
    return d;
  };
  const depth = nodes.length ? Math.max(...nodes.map((n) => depthOf(n.slug))) : 0;

  // Ancestors, for redundant edges.
  const anc = new Map<string, Set<string>>();
  const ancestors = (s: string, seen = new Set<string>()): Set<string> => {
    const known = anc.get(s);
    if (known) return known;
    if (seen.has(s)) return new Set();
    seen.add(s);
    const out = new Set<string>();
    for (const p of prereqs.get(s)!) {
      out.add(p);
      for (const a of ancestors(p, seen)) out.add(a);
    }
    anc.set(s, out);
    return out;
  };
  let redundantEdges = 0;
  for (const [s, ps] of prereqs) {
    for (const p of ps) if (ps.some((q) => q !== p && ancestors(q).has(p))) redundantEdges++;
  }

  // Weakly connected components (union-find).
  const parent = new Map([...slugs].map((s) => [s, s]));
  const find = (s: string): string => (parent.get(s) === s ? s : find(parent.get(s)!));
  for (const [s, ps] of prereqs) for (const p of ps) parent.set(find(s), find(p));
  const components = new Set([...slugs].map(find)).size;

  const n = nodes.length;
  return {
    concepts: n,
    edges,
    entryPoints: nodes.filter((x) => prereqs.get(x.slug)!.length === 0).length,
    endPoints: nodes.filter((x) => !needed.has(x.slug)).length,
    depth,
    components,
    redundantEdges,
    chainLike: n >= 6 && depth >= n - 1,
    citedShare: n ? nodes.filter((x) => (x.citations?.length ?? 0) > 0).length / n : 0,
  };
}
