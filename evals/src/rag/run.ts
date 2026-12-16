// ─────────────────────────────────────────────────────────────────────────────
// Retrieval suite (docs/EVALS.md §7). Free, but needs Postgres: it builds a
// throwaway database (migrated + seeded, apps/web/test/throwaway-db.ts) and
// runs the production searchKnowledge on it.
//
// Corpus: the seed course's curriculum chunks (one per concept) plus a "DSA
// notes" document with a lesson chunk per concept and a worked-example chunk
// per seed question (stem, code, explanation): 60 chunks over 12 concepts.
// Queries: goldens/rag-queries.jsonl, 48 queries labelled with the concept
// they are about, in four styles (agent keywords, learner question, broad
// multi-word, paraphrase without the key term). A chunk is relevant when it
// belongs to the labelled concept.
//
// Variants: full-text matching all words (the original) vs ranked by coverage
// (current), with and without contextual preambles ("Course › Concept"), and
// with the concept passed in, as the Tutor and Author call it. Vector search
// is reported only when VOYAGE_API_KEY is set (it would need the corpus embedded).
//
//   npm run eval:rag        TEST_DATABASE_URL=… to pick the Postgres server
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createThrowawayDb } from '../../../apps/web/test/throwaway-db';
import { DSA_CONCEPTS, isCodeItem } from '../../../apps/web/src/server/db/seed/dsa';
import { finish, type Metric, type Report } from '../lib/report';

interface Query {
  id: string;
  /** null for off-topic queries: nothing in the corpus is relevant. */
  concept: string | null;
  style: 'keyword' | 'question' | 'broad' | 'paraphrase' | 'off-topic';
  query: string;
}
const GOLDENS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../goldens');
const queries = readFileSync(path.join(GOLDENS, 'rag-queries.jsonl'), 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as Query);

const startedAt = new Date().toISOString();
// Vector and hybrid variants are opt-in (EVAL_RAG_VECTORS=1): they embed the
// corpus and queries with Voyage (3 batched requests). Otherwise the suite is
// free and never touches a key.
const VECTORS = process.env.EVAL_RAG_VECTORS === '1';
if (VECTORS) {
  const { config } = await import('dotenv');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  config({ path: path.join(root, 'apps/web/.env.local'), quiet: true });
  config({ path: path.join(root, '.env'), quiet: true });
  if (!process.env.VOYAGE_API_KEY) throw new Error('EVAL_RAG_VECTORS=1 needs VOYAGE_API_KEY');
} else {
  delete process.env.VOYAGE_API_KEY;
}
const tdb = await createThrowawayDb('alp_rag');
process.env.DATABASE_URL = tdb.url;

let report: (Omit<Report, 'run' | 'metrics' | 'finishedAt'> & { metrics: Metric[] }) | null = null;
try {
  // The app's db module reads DATABASE_URL on import.
  const { db, schema } = await import('../../../apps/web/src/server/db');
  const { searchKnowledge } = await import('../../../apps/web/src/server/rag/retrieve');
  const { embed } = await import('../../../apps/web/src/server/rag/embed');
  const { MIN_SIMILARITY } = await import('../../../apps/web/src/server/rag/retrieve');
  const { eq } = await import('drizzle-orm');

  const courseId = tdb.seedCourseId;
  const concepts = await db.select().from(schema.concepts).where(eq(schema.concepts.courseId, courseId));
  const idBySlug = new Map(concepts.map((c) => [c.slug, c.id]));
  const slugById = new Map(concepts.map((c) => [c.id, c.slug]));

  // ── Corpus: add the notes document ───────────────────────────────────────
  const [doc] = await db.insert(schema.documents).values({ courseId, title: 'DSA notes', kind: 'upload' }).returning();
  let ordinal = 0;
  const notes = DSA_CONCEPTS.flatMap((c) => [
    { concept: c.slug, context: `DSA notes › ${c.name}`, content: c.lesson },
    // Coding exercises (Step 47) are appended last and left out, so the corpus and its worked-example numbers stay as they were.
    ...c.items.flatMap((it) => (isCodeItem(it) ? [] : [it])).map((it, i) => ({
      concept: c.slug,
      context: `DSA notes › ${c.name} › Worked example ${i + 1}`,
      content: [it.stem, it.code ?? '', it.explanation].filter(Boolean).join('\n\n'),
    })),
  ]);
  await db.insert(schema.chunks).values(
    notes.map((n) => ({ documentId: doc!.id, courseId, conceptId: idBySlug.get(n.concept)!, ordinal: ordinal++, context: n.context, content: n.content })),
  );
  const corpus = await db.select({ id: schema.chunks.id, conceptId: schema.chunks.conceptId, context: schema.chunks.context }).from(schema.chunks).where(eq(schema.chunks.courseId, courseId));
  const relevantCount = new Map<string, number>();
  for (const c of corpus) if (c.conceptId) relevantCount.set(c.conceptId, (relevantCount.get(c.conceptId) ?? 0) + 1);

  // ── Runs ──────────────────────────────────────────────────────────────────
  interface Row {
    variant: string;
    q: Query;
    ranks: number[]; // 1-based ranks of relevant chunks in the top 10
    returned: number;
    recall5: number;
  }
  const rows: Row[] = [];
  const FLOORS = [...new Set([0.3, 0.35, 0.4, 0.45, 0.5, MIN_SIMILARITY])].sort((a, b) => a - b);
  // Batched embeddings (vector runs only): queries once, corpus with and without preambles.
  const queryVec = new Map<string, number[]>();
  let docVec: { withPreamble: number[][]; without: number[][]; ids: string[] } | null = null;
  if (VECTORS) {
    const qv = await embed(queries.map((q) => q.query), 'query');
    queries.forEach((q, i) => queryVec.set(q.id, qv[i]!));
    const rowsForEmbed = await db.select({ id: schema.chunks.id, context: schema.chunks.context, content: schema.chunks.content }).from(schema.chunks).where(eq(schema.chunks.courseId, courseId));
    docVec = {
      ids: rowsForEmbed.map((r) => r.id),
      withPreamble: await embed(rowsForEmbed.map((r) => `${r.context ?? ''}\n\n${r.content}`), 'document'),
      without: await embed(rowsForEmbed.map((r) => r.content), 'document'),
    };
  }
  async function setEmbeddings(which: 'withPreamble' | 'without') {
    if (!docVec) return;
    for (let i = 0; i < docVec.ids.length; i++) await db.update(schema.chunks).set({ embedding: docVec[which][i]! }).where(eq(schema.chunks.id, docVec.ids[i]!));
  }

  async function run(variant: string, opts: { textMatch: 'ranked' | 'all'; withConcept: boolean; minCoverage?: number; minSimilarity?: number; text?: boolean; vector?: boolean }) {
    for (const q of queries) {
      if (opts.withConcept && !q.concept) continue;
      const conceptId = q.concept ? idBySlug.get(q.concept)! : null;
      const vector = opts.vector ?? false;
      const hits = await searchKnowledge({
        courseId,
        query: q.query,
        k: 10,
        textMatch: opts.textMatch,
        minCoverage: opts.minCoverage,
        minSimilarity: opts.minSimilarity,
        conceptId: opts.withConcept ? conceptId! : undefined,
        channels: { text: opts.text ?? true, vector },
        queryVector: vector ? (queryVec.get(q.id) ?? null) : null,
      });
      const ranks = hits.flatMap((h, i) => (h.conceptId === conceptId ? [i + 1] : []));
      const rel = conceptId ? Math.min(5, relevantCount.get(conceptId) ?? 0) : 0;
      rows.push({ variant, q, ranks, returned: hits.length, recall5: rel ? ranks.filter((r) => r <= 5).length / rel : 0 });
    }
  }

  await run('all words · preambles', { textMatch: 'all', withConcept: false });
  await run('ranked · preambles', { textMatch: 'ranked', withConcept: false });
  await run('ranked · preambles · concept given', { textMatch: 'ranked', withConcept: true });
  for (const m of [0, 0.34, 0.5, 0.67]) await run(`ranked · preambles · coverage ≥ ${m}`, { textMatch: 'ranked', withConcept: false, minCoverage: m });
  if (VECTORS) {
    await setEmbeddings('withPreamble');
    // Rows without a "similarity ≥" label use no floor (minSimilarity 0).
    await run('vector · preambles', { textMatch: 'ranked', withConcept: false, text: false, vector: true, minSimilarity: 0 });
    await run('hybrid (RRF) · preambles', { textMatch: 'ranked', withConcept: false, vector: true, minSimilarity: 0 });
    await run('hybrid (RRF) · preambles · concept given', { textMatch: 'ranked', withConcept: true, vector: true, minSimilarity: 0 });
    for (const f of FLOORS) {
      await run(`vector · preambles · similarity ≥ ${f}`, { textMatch: 'ranked', withConcept: false, text: false, vector: true, minSimilarity: f });
      await run(`hybrid (RRF) · preambles · similarity ≥ ${f}`, { textMatch: 'ranked', withConcept: false, vector: true, minSimilarity: f });
    }
  }
  // Without contextual preambles (tsv is generated from context + content, so it follows).
  const contexts = new Map(corpus.map((c) => [c.id, c.context]));
  await db.update(schema.chunks).set({ context: null }).where(eq(schema.chunks.courseId, courseId));
  await run('all words · no preambles', { textMatch: 'all', withConcept: false });
  await run('ranked · no preambles', { textMatch: 'ranked', withConcept: false });
  if (VECTORS) {
    await setEmbeddings('without');
    await run('vector · no preambles', { textMatch: 'ranked', withConcept: false, text: false, vector: true, minSimilarity: 0 });
    await run('hybrid (RRF) · no preambles', { textMatch: 'ranked', withConcept: false, vector: true, minSimilarity: 0 });
  }
  for (const [id, context] of contexts) await db.update(schema.chunks).set({ context }).where(eq(schema.chunks.id, id));

  // ── Metrics ───────────────────────────────────────────────────────────────
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
  const stats = (rs: Row[]) => ({
    hit5: mean(rs.map((r) => (r.ranks.some((x) => x <= 5) ? 1 : 0))),
    mrr: mean(rs.map((r) => (r.ranks.length ? 1 / r.ranks[0]! : 0))),
    recall5: mean(rs.map((r) => r.recall5)),
    empty: mean(rs.map((r) => (r.returned === 0 ? 1 : 0))),
  });
  const of = (variant: string, style?: Query['style']) => rows.filter((r) => r.variant === variant && r.q.concept !== null && (!style || r.q.style === style));
  const offTopic = (variant: string) => rows.filter((r) => r.variant === variant && r.q.concept === null);
  const answered = (rs: Row[]) => mean(rs.map((r) => (r.returned > 0 ? 1 : 0)));
  const variants = [...new Set(rows.map((r) => r.variant))];
  const cur = stats(of('ranked · preambles'));
  const old = stats(of('all words · preambles'));

  const metrics: Metric[] = [
    { name: 'Hit@5 (ranked full-text, as shipped)', value: cur.hit5, threshold: ['>=', 0.9], format: 'pct', note: `${queries.filter((q) => q.concept).length} on-topic queries, ${corpus.length} chunks` },
    { name: 'MRR (ranked full-text)', value: cur.mrr, threshold: ['>=', 0.85], format: 'num' },
    { name: 'Recall@5 (ranked full-text)', value: cur.recall5, threshold: ['>=', 0.55], format: 'pct', note: 'share of the concept’s chunks in the top 5 (max 5)' },
    { name: 'Queries with no results (ranked)', value: cur.empty, threshold: ['<=', 0.05], format: 'pct' },
    { name: 'Hit@5 gain over all-words matching', value: cur.hit5 - old.hit5, threshold: ['>=', 0], format: 'pct', note: 'regression check: ranked must never be worse' },
    { name: 'Queries with no results (all words, old)', value: old.empty, format: 'pct', note: 'report' },
    ...(VECTORS
      ? ((shipped = `hybrid (RRF) · preambles · similarity ≥ ${MIN_SIMILARITY}`): Metric[] => [
          { name: `Hit@5 (hybrid, as shipped: similarity ≥ ${MIN_SIMILARITY})`, value: stats(of(shipped)).hit5, threshold: ['>=', 0.9], format: 'pct' },
          { name: 'Recall@5 (hybrid, as shipped)', value: stats(of(shipped)).recall5, threshold: ['>=', 0.6], format: 'pct', note: 'vector runs only' },
          { name: 'Off-topic queries that return chunks (hybrid, as shipped)', value: answered(offTopic(shipped)), format: 'pct', note: `report; no floor: ${(answered(offTopic('hybrid (RRF) · preambles')) * 100).toFixed(0)}%` },
        ])()
      : []),
    { name: 'Off-topic queries that return chunks (ranked)', value: answered(offTopic('ranked · preambles')), format: 'pct', note: `report: ${offTopic('ranked · preambles').length} queries with nothing relevant in the corpus; old all-words: ${(answered(offTopic('all words · preambles')) * 100).toFixed(0)}%` },
  ];

  const fmt = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : 'n/a');
  // Top-1 cosine similarity per query (Voyage vectors are unit length, so a dot
  // product), on the preamble embeddings: how well a floor can separate on-topic
  // from off-topic queries.
  const topSim = (q: Query) => {
    const v = queryVec.get(q.id)!;
    return Math.max(...docVec!.withPreamble.map((d) => d.reduce((a, x, i) => a + x * v[i]!, 0)));
  };
  const quantiles = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    const at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]!;
    return [s[0]!, at(0.1), at(0.5), at(0.9), s[s.length - 1]!].map(fmt);
  };
  const styles: Query['style'][] = ['keyword', 'question', 'broad', 'paraphrase'];
  report = {
    suite: 'rag',
    startedAt,
    config: { queries: queries.length, chunks: corpus.length, concepts: concepts.length, vector: VECTORS ? `on (${process.env.VOYAGE_MODEL ?? 'voyage-3.5'})` : 'off (EVAL_RAG_VECTORS=1 to measure)' },
    metrics,
    tables: [
      {
        title: 'Variants',
        header: ['Variant', 'Hit@5', 'MRR', 'Recall@5', 'No results', 'Off-topic answered'],
        rows: variants.map((v) => {
          const s = stats(of(v));
          return [v, fmt(s.hit5), fmt(s.mrr), fmt(s.recall5), fmt(s.empty), offTopic(v).length ? fmt(answered(offTopic(v))) : '—'];
        }),
      },
      {
        title: 'Hit@5 by query style',
        header: ['Variant', ...styles],
        rows: ['all words · preambles', 'ranked · preambles', 'ranked · no preambles', ...(VECTORS ? ['vector · preambles', 'hybrid (RRF) · preambles'] : [])].map((v) => [v, ...styles.map((st) => fmt(stats(of(v, st)).hit5))]),
      },
      ...(VECTORS
        ? [
            {
              title: 'Top-1 cosine similarity (vector, preambles)',
              header: ['Queries', 'n', 'min', 'p10', 'median', 'p90', 'max'],
              rows: [
                ['on-topic', queries.filter((q) => q.concept).length, ...quantiles(queries.filter((q) => q.concept).map(topSim))],
                ...styles.map((st) => [`  ${st}`, queries.filter((q) => q.style === st).length, ...quantiles(queries.filter((q) => q.style === st).map(topSim))]),
                ['off-topic', queries.filter((q) => !q.concept).length, ...quantiles(queries.filter((q) => !q.concept).map(topSim))],
              ],
            },
          ]
        : []),
    ],
    failures: of('ranked · preambles')
      .filter((r) => !r.ranks.some((x) => x <= 5))
      .map((r) => ({ id: r.q.id, style: r.q.style, concept: r.q.concept, query: r.q.query, firstRelevantRank: r.ranks[0] ?? null })),
    notes: [
      'A chunk counts as relevant when it belongs to the labelled concept. Labels are the author’s first pass (48 queries; EVALS §7 asks for ~200).',
      'Gates are regression floors a little under the measured values (hit@5 0.98, MRR 0.93, recall@5 0.63 since the Step 23 seed re-tag added misconception text to the curriculum chunks). With 60 chunks over 12 concepts hit@5 saturates; MRR and recall@5 are the informative numbers.',
      'Coverage sweep: a floor on the share of query words a partial match must contain trades on-topic hits for fewer off-topic matches. Production uses none (MIN_COVERAGE in retrieve.ts) and labels partial matches instead.',
      '"concept given" passes the labelled concept, as the Tutor and Item Author do, so it is an upper bound on what graph expansion adds, not a fair comparison.',
      VECTORS
        ? `Vector variants embed the corpus with Voyage (input_type document) and queries once (input_type query). Hybrid = production RRF of full-text and vector ranks. Without a floor, vector search returns its k nearest chunks and answers every off-topic query; production drops vector hits below cosine similarity ${MIN_SIMILARITY} (MIN_SIMILARITY in retrieve.ts), chosen from the top-1 similarity table. Full-text partial matches still answer some off-topic queries in hybrid mode.`
        : 'Vector search (Voyage) and hybrid fusion are opt-in (EVAL_RAG_VECTORS=1, needs VOYAGE_API_KEY); CI runs full-text only.',
      `Concepts: ${[...slugById.values()].join(', ')}.`,
    ],
  };
} finally {
  await globalThis.__alpSql?.end({ timeout: 5 });
  await tdb.drop();
}
finish(report!);
